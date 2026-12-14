/**
 * The access layer: the ONE entry point used by UI resolvers, Rovo actions and MCP tools.
 *
 * Every operation follows the same steps:
 *   1. check the policy (who may do this?),
 *   2. load data through the repository,
 *   3. filter reads by what the caller can actually see,
 *   4. audit every AI call (allowed or denied).
 *
 * Storage, permission checks and audit are passed in as small interfaces ("ports"), so the
 * tests can run all of this without Forge.
 */
import { approve, buildDecision, editWording, isDecisionId, markSuperseded, reject, ValidationError, withdraw, type WordingEdit } from '../domain/decision';
import { checkPolicy, createdByFor, initialStatus, type Operation } from '../domain/policy';
import type { AdfDecisionItem } from '../domain/adf';
import { planImport, type ImportCandidate } from '../domain/confluenceImport';
import { checkDraft, isDecidedOnIssue, matchIssue, MAX_MATCHES, type DraftCheck, type DraftLike, type IssueFacts, type Match } from '../domain/matching';
import { searchDecisions, type SearchFilter } from '../domain/search';
import type { AuditEntry, Caller, Decision, DecisionDraft } from '../domain/types';
import { filterVisible, type VisibilityFacts, type VisibleDecision } from '../domain/visibility';

export interface DecisionRepo {
  get(id: string): Promise<Decision | undefined>;
  /** All decisions (bounded), newest first. */
  listAll(): Promise<Decision[]>;
  /** Allocates the next D-nnn id and stores the decision built for it. */
  create(build: (id: string) => Decision): Promise<Decision>;
  update(decision: Decision): Promise<void>;
  /** Stores the superseded decision and its replacement atomically. */
  supersede(old: (replacementId: string) => Decision, build: (id: string) => Decision): Promise<Decision>;
}

export interface PermissionPort {
  isJiraAdmin(caller: Caller): Promise<boolean>;
  visibility(caller: Caller, decisions: Decision[]): Promise<VisibilityFacts>;
  /** Keys of the Jira projects the caller (or the person an AI acts for) can browse. */
  projectKeys(caller: Caller): Promise<string[]>;
}

export interface AuditPort {
  /** Appends an entry; an entry with the same `id` as an earlier one replaces it. */
  append(entry: AuditEntry): Promise<void>;
  /** Newest first. Only the Jira-side store can list (Confluence-side entries are queued to it). */
  list?(limit: number): Promise<AuditEntry[]>;
}

export interface Ports {
  repo: DecisionRepo;
  permissions: PermissionPort;
  audit: AuditPort;
  now: () => number;
}

export class AccessDeniedError extends Error {
  constructor(public readonly reason: string) {
    super(MESSAGES[reason] ?? `Not allowed (${reason}).`);
    this.name = 'AccessDeniedError';
  }
}

const MESSAGES: Record<string, string> = {
  'write-denied-for-ai': 'AI assistants can only propose decisions. A person has to approve them.',
  'not-owner-or-admin': 'Only the decision owner or a Jira admin can do this.',
  'not-found': 'That decision does not exist, or you cannot see it.',
  'no-principal': 'No signed-in user is attached to this request.',
  'project-not-visible': "You don't have access to that Jira project.",
  'admin-only': 'Only Jira admins can see the audit log.',
  'audit-unavailable': 'Decision Memory could not record this request in its audit log, so it was refused. Please try again in a moment.',
};

export interface DecisionView extends VisibleDecision {
  canDecide: boolean; // may this caller approve / reject / supersede it?
  chain: Decision[]; // supersede chain, oldest first, only the links this caller can see
}

export function createAccessLayer(ports: Ports) {
  const { repo, permissions, audit, now } = ports;

  /** Loads decisions and returns only those the caller may see. */
  async function visible(caller: Caller, decisions: Decision[]): Promise<VisibleDecision[]> {
    if (decisions.length === 0) return [];
    const facts = await permissions.visibility(caller, decisions);
    return filterVisible(decisions, caller, facts);
  }

  async function guard(op: Operation, caller: Caller, decision: Decision | null) {
    const needsAdmin = op !== 'read' && op !== 'propose' && caller.kind === 'human' && decision?.owner !== caller.accountId;
    const isAdmin = needsAdmin ? await permissions.isJiraAdmin(caller) : false;
    const result = checkPolicy(op, caller, decision, isAdmin);
    if (!result.allowed) throw new AccessDeniedError(result.reason);
  }

  /** Loads one decision the caller can see, or throws not-found (no existence leak). */
  async function loadVisible(caller: Caller, id: string): Promise<VisibleDecision> {
    if (!isDecisionId(id)) throw new AccessDeniedError('not-found');
    const decision = await repo.get(id);
    const [seen] = decision ? await visible(caller, [decision]) : [];
    if (!seen) throw new AccessDeniedError('not-found');
    return seen;
  }

  const layer = {
    async search(caller: Caller, filter: SearchFilter): Promise<VisibleDecision[]> {
      await guard('read', caller, null);
      const all = await repo.listAll();
      const matching = searchDecisions(all, filter);
      return visible(caller, matching);
    },

    async get(caller: Caller, id: string): Promise<DecisionView> {
      await guard('read', caller, null);
      const seen = await loadVisible(caller, id);
      const chain = await loadChain(seen.decision);
      const visibleChain = (await visible(caller, chain)).map((v) => v.decision);
      let canDecide = false;
      if (caller.kind === 'human') {
        canDecide =
          seen.decision.owner === caller.accountId || (await permissions.isJiraAdmin(caller));
      }
      return { ...seen, canDecide, chain: visibleChain };
    },

    /**
     * Guardrail for a Jira issue, limited to what the caller may see:
     * - conflicts: active decisions the issue may go against (count + badge use only these);
     * - decidedHere: decisions logged *from* this issue, which are its record, not conflicts.
     * The issue facts must come from a trusted source (Forge context + Jira REST), not from input.
     */
    async relatedToIssue(
      caller: Caller,
      issue: IssueFacts,
    ): Promise<{ conflicts: Match[]; decidedHere: Decision[] }> {
      await guard('read', caller, null);
      const all = await repo.listAll();
      const candidates = matchIssue(issue, all);
      const own = all.filter((d) => isDecidedOnIssue(d, issue) && (d.status === 'active' || d.status === 'pending'));
      const allowed = new Set(
        (await visible(caller, [...candidates.map((m) => m.decision), ...own])).map((v) => v.decision.id),
      );
      return {
        conflicts: candidates.filter((m) => allowed.has(m.decision.id)).slice(0, MAX_MATCHES),
        decidedHere: own.filter((d) => allowed.has(d.id)),
      };
    },

    /**
     * Before saving or approving: which visible active decisions does this draft duplicate,
     * possibly contradict, or relate to? Never changes anything.
     */
    async checkDraft(caller: Caller, draft: DraftLike, excludeIds: string[] = []): Promise<DraftCheck[]> {
      await guard('read', caller, null);
      const found = checkDraft(draft, await repo.listAll(), excludeIds);
      const allowed = new Set((await visible(caller, found.map((f) => f.decision))).map((v) => v.decision.id));
      return found.filter((f) => allowed.has(f.decision.id));
    },

    /** Jira projects the caller may file decisions in (so the agent only suggests real ones). */
    async projectsFor(caller: Caller): Promise<string[]> {
      await guard('read', caller, null);
      return (await permissions.projectKeys(caller)).sort();
    },

    /** Log (human) or propose (AI) a decision. AI proposals are always pending. */
    async propose(caller: Caller, draft: DecisionDraft, via: Decision['createdVia'] = caller.channel): Promise<Decision> {
      await guard('propose', caller, null);
      const owner = draft.owner ?? (caller.kind === 'human' ? caller.accountId : null);
      const status = initialStatus(caller, owner);
      const projectKey = String(draft.projectKey ?? '').trim().toUpperCase();
      await requireProjectAccess(caller, projectKey);

      return repo.create((id) =>
        buildDecision({
          id,
          draft: { ...draft, owner, supersedes: null },
          status,
          createdBy: createdByFor(caller),
          createdVia: via,
          onBehalfOf: caller.kind === 'ai' ? (caller.accountId ?? undefined) : undefined,
          now: now(),
        }),
      );
    },

    async approve(caller: Caller, id: string): Promise<Decision> {
      denyAi(caller);
      const { decision } = await loadVisible(caller, id);
      await guard('approve', caller, decision);
      const updated = approve(decision, (caller as { accountId: string }).accountId, now());
      await repo.update(updated);
      return updated;
    },

    async reject(caller: Caller, id: string, note?: string): Promise<Decision> {
      denyAi(caller);
      const { decision } = await loadVisible(caller, id);
      await guard('reject', caller, decision);
      const updated = reject(decision, (caller as { accountId: string }).accountId, now(), note?.slice(0, 500));
      await repo.update(updated);
      return updated;
    },

    /**
     * Confluence import, step 1: the page's `/decision` items, marking ones already in the ledger.
     * The page must already have been read *as the caller* (so they can see it).
     */
    async planPageImport(caller: Caller, pageId: string, items: AdfDecisionItem[]): Promise<ImportCandidate[]> {
      denyAi(caller);
      const plan = planImport(pageId, items, await repo.listAll());
      const imported = (await Promise.all(plan.map((p) => (p.alreadyImportedAs ? repo.get(p.alreadyImportedAs) : null))))
        .filter((d): d is Decision => d !== null);
      const visibleIds = new Set((await visible(caller, imported)).map((v) => v.decision.id));
      // Don't reveal IDs of decisions the caller can't see; just say it's already imported.
      return plan.map((p) =>
        p.alreadyImportedAs && !visibleIds.has(p.alreadyImportedAs) ? { ...p, alreadyImportedAs: 'another project' } : p,
      );
    },

    /**
     * Confluence import, step 2: creates the chosen items as active decisions owned by the importer
     * (a person wrote them as decisions and a person confirmed the import). Already-imported items
     * are skipped, so importing twice is harmless.
     */
    async importFromPage(
      caller: Caller,
      page: { id: string; title: string; url: string | null; createdAt: string },
      items: AdfDecisionItem[],
      options: { projectKey: string; tags?: string; tagsByLocalId?: Record<string, string> },
    ): Promise<{ created: Decision[]; skipped: string[] }> {
      denyAi(caller);
      const plan = planImport(page.id, items, await repo.listAll());
      const created: Decision[] = [];
      const skipped: string[] = [];
      for (const item of plan) {
        if (item.alreadyImportedAs || !item.localId) {
          skipped.push(item.title);
          continue;
        }
        created.push(
          await layer.propose(
            caller,
            {
              title: item.title,
              statement: item.text,
              decidedAt: page.createdAt.slice(0, 10),
              projectKey: options.projectKey,
              // Each decision's own tags plus the optional tags shared by the whole import.
              tags: [options.tagsByLocalId?.[item.localId] ?? '', options.tags ?? ''].join(','),
              source: {
                type: 'confluence-page',
                id: page.id,
                url: page.url,
                excerpt: `${page.title}: ${item.text}`,
                localId: item.localId,
              },
            },
            'import',
          ),
        );
      }
      return { created, skipped };
    },

    /** The AI audit log (who asked what through Rovo or MCP, allowed or denied). Jira admins only. */
    async auditLog(caller: Caller, limit = 200): Promise<AuditEntry[]> {
      if (caller.kind !== 'human' || !(await permissions.isJiraAdmin(caller))) throw new AccessDeniedError('admin-only');
      return audit.list ? audit.list(Math.min(Math.max(1, limit), 500)) : [];
    },

    /** Retires an active decision logged by mistake (owner or admin, with a reason). Never AI. */
    async withdraw(caller: Caller, id: string, reason: string): Promise<Decision> {
      denyAi(caller);
      const { decision } = await loadVisible(caller, id);
      await guard('withdraw', caller, decision);
      const updated = withdraw(decision, (caller as { accountId: string }).accountId, now(), String(reason ?? ''));
      await repo.update(updated);
      return updated;
    },

    /** Fixes typos / wording of an active or pending decision (owner or admin). Recorded in history. */
    async edit(caller: Caller, id: string, changes: WordingEdit): Promise<Decision> {
      denyAi(caller);
      const { decision } = await loadVisible(caller, id);
      await guard('edit', caller, decision);
      const updated = editWording(decision, changes ?? {}, (caller as { accountId: string }).accountId, now());
      await repo.update(updated);
      return updated;
    },

    /** Replaces an active decision with a new active one. The old one becomes "superseded". */
    async supersede(caller: Caller, oldId: string, draft: DecisionDraft): Promise<Decision> {
      denyAi(caller);
      const { decision: old } = await loadVisible(caller, oldId);
      await guard('supersede', caller, old);
      if (old.status !== 'active') throw new ValidationError(`Only active decisions can be superseded; ${old.id} is ${old.status}.`);
      const human = caller as { accountId: string };
      const projectKey = String(draft.projectKey ?? old.projectKey).trim().toUpperCase();
      await requireProjectAccess(caller, projectKey);
      const at = now();

      return repo.supersede(
        (replacementId) => markSuperseded(old, replacementId, human.accountId, at),
        (id) =>
          buildDecision({
            id,
            draft: { ...draft, projectKey, owner: draft.owner ?? human.accountId, supersedes: old.id },
            status: 'active',
            createdBy: human.accountId,
            createdVia: 'ui',
            now: at,
          }),
      );
    },

    /**
     * Runs an AI tool call and writes one audit entry, whatever happens.
     * `count` tells how many records the result exposed.
     */
    async audited<T>(
      caller: Caller,
      tool: string,
      params: unknown,
      run: () => Promise<T>,
      count: (result: T) => number,
      opts: { writes?: boolean } = {},
    ): Promise<T> {
      if (caller.kind !== 'ai') return run();
      const entry: AuditEntry = {
        at: now(),
        channel: caller.channel,
        caller: caller.channel === 'mcp' ? 'mcp-client' : caller.agent,
        accountId: caller.accountId,
        tool,
        params: truncateParams(params),
        resultCount: 0,
        allowed: true,
        reason: 'ok',
      };
      const refuse = (e: unknown): never => {
        console.error(`audit append failed, AI call refused (${entry.channel} ${tool})`, String(e));
        throw new AccessDeniedError('audit-unavailable');
      };
      // A call that changes data is logged *before* the change: if that fails, nothing is written.
      // The outcome then replaces this entry (same id); if that fails, the "in progress" entry stays.
      if (opts.writes) {
        entry.id = `${entry.at}-${Math.random().toString(36).slice(2, 10)}`;
        await audit.append({ ...entry, reason: 'in progress' }).catch(refuse);
      }
      let outcome: { ok: true; result: T } | { ok: false; err: unknown };
      try {
        const result = await run();
        entry.resultCount = count(result);
        outcome = { ok: true, result };
      } catch (err) {
        entry.allowed = !(err instanceof AccessDeniedError);
        entry.reason = err instanceof AccessDeniedError ? err.reason : `error: ${String(err).slice(0, 200)}`;
        outcome = { ok: false, err };
      }
      // Fail closed: an AI call that can't be logged is refused, so "every AI call is logged" holds.
      await audit.append(entry).catch(refuse);
      if (!outcome.ok) throw outcome.err;
      return outcome.result;
    },
  };

  /** State changes always need a human; refuse AI callers before touching data. */
  function denyAi(caller: Caller) {
    if (caller.kind === 'ai') throw new AccessDeniedError('write-denied-for-ai');
  }

  async function requireProjectAccess(caller: Caller, projectKey: string) {
    if (!projectKey) throw new ValidationError('Choose a valid Jira project.');
    const probe = { projectKey, source: { type: 'manual' } } as Decision;
    const facts = await permissions.visibility(caller, [probe]);
    if (facts.projects[projectKey] !== 'yes') throw new AccessDeniedError('project-not-visible');
  }

  /** Walks supersedes/supersededBy links (max 10 each way). */
  async function loadChain(d: Decision): Promise<Decision[]> {
    const before: Decision[] = [];
    let cursor = d.supersedes;
    for (let i = 0; cursor && i < 10; i++) {
      const prev = await repo.get(cursor);
      if (!prev) break;
      before.unshift(prev);
      cursor = prev.supersedes;
    }
    const after: Decision[] = [];
    cursor = d.supersededBy;
    for (let i = 0; cursor && i < 10; i++) {
      const next = await repo.get(cursor);
      if (!next) break;
      after.push(next);
      cursor = next.supersededBy;
    }
    return [...before, d, ...after];
  }

  return layer;
}

export type AccessLayer = ReturnType<typeof createAccessLayer>;

function truncateParams(params: unknown): string {
  const text = JSON.stringify(params ?? null, (_k, v) => (typeof v === 'string' && v.length > 200 ? `${v.slice(0, 200)}…` : v));
  return text.length > 2048 ? `${text.slice(0, 2048)}…` : text;
}
