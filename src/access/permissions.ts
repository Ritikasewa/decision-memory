/**
 * Permission checks against Jira and Confluence (the PermissionPort for production).
 *
 * People (UI): we ask "as the user" (asUser), so the product answers with that user's own rights.
 * AI callers (Rovo / MCP): we ask "as the app" for the caller's accountId, using the bulk permission
 * check APIs. Spike I confirmed the app may check other users this way. Any error means "unknown",
 * and the pure filter (domain/visibility.ts) then fails closed for AI.
 *
 * A new port is created per request, so nothing is cached between users or sites.
 */
import { asApp, asUser, route } from '@forge/api';
import type { Caller, Decision } from '../domain/types';
import { sourceKey, type Access, type VisibilityFacts } from '../domain/visibility';
import type { PermissionPort } from './accessLayer';

const MAX_SOURCE_CHECKS = 20; // per request; the rest stay "unknown"

export function createForgePermissions(): PermissionPort {
  let adminCache: boolean | undefined;
  let projectCache: Map<string, { id: string; userCanBrowse: boolean | null }> | undefined;

  /** Project key → id, plus (for people) whether they can browse it. */
  async function projects(caller: Caller) {
    if (projectCache) return projectCache;
    const asCaller = caller.kind === 'human' ? asUser() : asApp();
    const map = new Map<string, { id: string; userCanBrowse: boolean | null }>();
    for (let startAt = 0; startAt < 1000; startAt += 100) {
      const res = await asCaller.requestJira(route`/rest/api/3/project/search?maxResults=100&startAt=${startAt}`);
      if (!res.ok) throw new Error(`project search failed: ${res.status}`);
      const body = (await res.json()) as { values: { id: string; key: string }[]; isLast?: boolean };
      // project/search returns only projects the requester can browse.
      for (const p of body.values) map.set(p.key, { id: p.id, userCanBrowse: caller.kind === 'human' ? true : null });
      if (body.isLast !== false) break;
    }
    projectCache = map;
    return map;
  }

  return {
    async isJiraAdmin(caller) {
      if (caller.kind !== 'human') return false;
      if (adminCache !== undefined) return adminCache;
      try {
        const res = await asUser().requestJira(route`/rest/api/3/mypermissions?permissions=ADMINISTER`);
        const body = (await res.json()) as { permissions?: { ADMINISTER?: { havePermission?: boolean } } };
        adminCache = res.ok && Boolean(body.permissions?.ADMINISTER?.havePermission);
      } catch {
        adminCache = false;
      }
      return adminCache;
    },

    async projectKeys(caller) {
      if (caller.kind === 'human') return [...(await projects(caller)).keys()];
      if (!caller.accountId) return [];
      const all = [...(await projects(caller)).keys()].slice(0, 100);
      const facts: VisibilityFacts = { projects: {}, sources: {} };
      await aiProjectAndIssueChecks(caller.accountId, all, [], facts, projects);
      return all.filter((k) => facts.projects[k] === 'yes');
    },

    async visibility(caller, decisions) {
      const facts: VisibilityFacts = { projects: {}, sources: {} };
      const keys = [...new Set(decisions.map((d) => d.projectKey))];
      const sources = uniqueSources(decisions).slice(0, MAX_SOURCE_CHECKS);

      if (caller.kind === 'human') {
        const known = await projects(caller).catch(() => undefined);
        for (const key of keys) facts.projects[key] = known ? (known.has(key) ? 'yes' : 'no') : 'unknown';
        await Promise.all(sources.map(async (d) => (facts.sources[sourceKey(d)!] = await sourceAsUser(d))));
        return facts;
      }

      if (!caller.accountId) return facts; // everything unknown → AI sees nothing
      await aiProjectAndIssueChecks(caller.accountId, keys, sources, facts, projects);
      await Promise.all(
        sources
          .filter((d) => d.source.type === 'confluence-page')
          .map(async (d) => (facts.sources[sourceKey(d)!] = await confluenceAsApp(d.source.id!, caller.accountId!))),
      );
      return facts;
    },
  };
}

function uniqueSources(decisions: Decision[]): Decision[] {
  const seen = new Map<string, Decision>();
  for (const d of decisions) {
    const key = sourceKey(d);
    if (key && !seen.has(key)) seen.set(key, d);
  }
  return [...seen.values()];
}

/** Can the signed-in user open the source? 200 = yes, 403/404 = no, anything else = unknown. */
async function sourceAsUser(d: Decision): Promise<Access> {
  const id = d.source.id!;
  try {
    const res =
      d.source.type === 'confluence-page'
        ? await asUser().requestConfluence(route`/wiki/api/v2/pages/${id}`)
        : await asUser().requestJira(route`/rest/api/3/issue/${id}?fields=summary`);
    return res.ok ? 'yes' : res.status === 403 || res.status === 404 ? 'no' : 'unknown';
  } catch {
    return 'unknown';
  }
}

/** One bulk Jira call: which of these projects and source issues may this account browse? */
async function aiProjectAndIssueChecks(
  accountId: string,
  keys: string[],
  sources: Decision[],
  facts: VisibilityFacts,
  projects: (caller: Caller) => Promise<Map<string, { id: string }>>,
) {
  for (const key of keys) facts.projects[key] = 'unknown';
  const issueSources = sources.filter((d) => d.source.type !== 'confluence-page');
  try {
    const all = await projects({ kind: 'ai', channel: 'rovo', accountId, agent: 'internal' });
    const ids = keys.map((k) => all.get(k)?.id).filter((id): id is string => Boolean(id));
    for (const key of keys) if (!all.has(key)) facts.projects[key] = 'no';
    const res = await asApp().requestJira(route`/rest/api/3/permissions/check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        accountId,
        projectPermissions: [
          {
            permissions: ['BROWSE_PROJECTS'],
            projects: ids.map(Number),
            issues: issueSources.map((d) => Number(d.source.id)).filter(Number.isFinite),
          },
        ],
      }),
    });
    if (!res.ok) return;
    const body = (await res.json()) as { projectPermissions?: { projects?: number[]; issues?: number[] }[] };
    const granted = body.projectPermissions?.[0] ?? {};
    const grantedProjects = new Set((granted.projects ?? []).map(String));
    const grantedIssues = new Set((granted.issues ?? []).map(String));
    for (const key of keys) {
      const id = all.get(key)?.id;
      if (id) facts.projects[key] = grantedProjects.has(id) ? 'yes' : 'no';
    }
    for (const d of issueSources) facts.sources[sourceKey(d)!] = grantedIssues.has(String(d.source.id)) ? 'yes' : 'no';
  } catch (err) {
    console.warn('AI permission check failed; failing closed', String(err));
  }
}

async function confluenceAsApp(pageId: string, accountId: string): Promise<Access> {
  try {
    const res = await asApp().requestConfluence(route`/wiki/rest/api/content/${pageId}/permission/check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ subject: { type: 'user', identifier: accountId }, operation: 'read' }),
    });
    if (res.status === 404) return 'no';
    if (!res.ok) return 'unknown';
    const body = (await res.json()) as { hasPermission?: boolean };
    return body.hasPermission ? 'yes' : 'no';
  } catch {
    return 'unknown';
  }
}
