/**
 * Ledger resolver functions (jira:globalPage). Thin layer: it builds the Caller from the
 * trusted resolver context, calls the access layer, and turns known errors into messages.
 */
import type Resolver from '@forge/resolver';
import { asUser, route } from '@forge/api';
import { accessLayerForRequest } from '../access';
import { createForgePermissions } from '../access/permissions';
import type { WordingEdit } from '../domain/decision';
import type { SearchFilter } from '../domain/search';
import type { DecisionDraft } from '../domain/types';
import { displayNames } from '../integrations/jira';
import { syncBridge } from '../store/bridge';
import { kvsDecisionRepo } from '../store/decisions';
import { normalizeTags } from '../domain/text';
import { handle } from './common';
import type { VisibleDecision } from '../domain/visibility';

/** The fields the table needs; the full record is loaded on demand. */
const row = ({ decision: d, unverifiedSource }: VisibleDecision) => ({
  id: d.id,
  title: d.title,
  status: d.status,
  owner: d.owner,
  decidedAt: d.decidedAt,
  tags: d.tags,
  projectKey: d.projectKey,
  restricted: d.restricted,
  createdVia: d.createdVia,
  unverifiedSource,
});

export function defineLedger(resolver: Resolver) {
  resolver.define(
    'bootstrap',
    handle(async (_p, caller) => {
      // Pick up AI proposals / audit entries queued from Confluence, and make sure the AI snapshot exists.
      await syncBridge(kvsDecisionRepo);
      const isAdmin = await createForgePermissions().isJiraAdmin(caller);
      return { accountId: (caller as { accountId: string }).accountId, isAdmin, projects: await browsableProjects() };
    }),
  );

  resolver.define(
    'search',
    handle(async (p: { query?: string; status?: SearchFilter['status']; tag?: string; projectKey?: string }, caller) => {
      const results = await accessLayerForRequest().search(caller, {
        query: p.query,
        status: p.status ?? 'current',
        tag: p.tag,
        projectKey: p.projectKey,
      });
      // Owner names for the table's avatar tooltips (asUser: only names this user may see).
      const owners = [...new Set(results.map((r) => r.decision.owner).filter((o): o is string => Boolean(o)))];
      const names = owners.length ? await displayNames(owners) : {};
      return results.map((r) => ({ ...row(r), ownerName: r.decision.owner ? (names[r.decision.owner] ?? null) : null }));
    }),
  );

  resolver.define('get', handle(async (p: { id: string }, caller) => accessLayerForRequest().get(caller, p.id)));

  resolver.define(
    'create',
    handle(async (p: { draft: DecisionDraft }, caller) => accessLayerForRequest().propose(caller, p.draft, 'ui')),
  );

  resolver.define('approve', handle(async (p: { id: string }, caller) => accessLayerForRequest().approve(caller, p.id)));

  resolver.define(
    'reject',
    handle(async (p: { id: string; note?: string }, caller) => accessLayerForRequest().reject(caller, p.id, p.note)),
  );

  resolver.define(
    'edit',
    handle(async (p: { id: string; changes: WordingEdit }, caller) => {
      const updated = await accessLayerForRequest().edit(caller, p.id, p.changes);
      // Log which fields changed (never their content), so edits can be checked in `forge logs`.
      console.log(`edited ${updated.id}: ${updated.history.at(-1)?.note?.replace(/"[^"]*"/g, '…') ?? ''}`);
      return updated;
    }),
  );

  resolver.define(
    'withdraw',
    handle(async (p: { id: string; reason: string }, caller) => accessLayerForRequest().withdraw(caller, p.id, p.reason)),
  );

  /** Related / duplicate / possibly contradicting active decisions for a draft, before saving or approving. */
  resolver.define(
    'checkDraft',
    handle(async (p: { draft: DecisionDraft; excludeIds?: string[] }, caller) => {
      const d = p.draft ?? ({} as DecisionDraft);
      const checks = await accessLayerForRequest().checkDraft(
        caller,
        {
          title: String(d.title ?? '').slice(0, 300),
          statement: String(d.statement ?? '').slice(0, 3000),
          rationale: String(d.rationale ?? '').slice(0, 3000),
          tags: normalizeTags(d.tags),
          projectKey: String(d.projectKey ?? '').toUpperCase(),
        },
        Array.isArray(p.excludeIds) ? p.excludeIds.map(String).slice(0, 10) : [],
      );
      return checks.map((c) => ({
        id: c.decision.id,
        title: c.decision.title,
        statement: c.decision.statement,
        owner: c.decision.owner,
        decidedAt: c.decision.decidedAt,
        relation: c.relation,
        why: c.why,
      }));
    }),
  );

  resolver.define(
    'supersede',
    handle(async (p: { id: string; draft: DecisionDraft }, caller) => accessLayerForRequest().supersede(caller, p.id, p.draft)),
  );
}

/** Projects the current user can browse (for the project pickers). */
export async function browsableProjects() {
  const res = await asUser().requestJira(route`/rest/api/3/project/search?maxResults=100&orderBy=name`);
  const body = res.ok ? ((await res.json()) as { values: { key: string; name: string }[] }) : { values: [] };
  return body.values.map((p) => ({ key: p.key, name: p.name }));
}
