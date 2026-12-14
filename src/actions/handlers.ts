/**
 * Rovo (and later MCP) action logic. No Forge imports: everything external comes in through
 * `ActionEnv`, so these are unit-tested with the in-memory fakes.
 *
 * Rules (CLAUDE.md "Access layer"):
 *  - every call goes through the access layer and is audited;
 *  - AI only reads, except proposals, which are always saved as *pending*;
 *  - AI never sees restricted decisions (enforced by the access layer and the snapshot);
 *  - the accountId comes from the Forge context (in `caller`), never from action inputs.
 */
import { AccessDeniedError, type AccessLayer } from '../access/accessLayer';
import { isDecisionId, ValidationError } from '../domain/decision';
import { normalizeTags } from '../domain/text';
import { sourceLink } from '../domain/links';
import type { IssueFacts } from '../domain/matching';
import { explainMatch, ledgerInconsistencies } from '../domain/matching';
import type { Caller, Decision, DecisionDraft, DecisionSource } from '../domain/types';

export interface PageContent {
  id: string;
  title: string;
  url: string | null;
  text: string;
  items: { text: string }[];
}

/** Where the user is while chatting with the agent (from the action payload's `context`, set by Rovo). */
export interface ActionLocation {
  issueKey?: string;
  issueId?: string;
  issueUrl?: string;
  pageId?: string;
  pageUrl?: string;
}

export interface ActionEnv {
  layer: AccessLayer;
  caller: Caller;
  location: ActionLocation;
  readIssue(key: string): Promise<IssueFacts>; // as the user
  readPage(id: string): Promise<PageContent>; // as the user
  ownerNames(accountIds: string[]): Promise<Record<string, string>>;
}

const ISSUE_KEY = /^[A-Z][A-Z0-9_]{0,19}-\d{1,9}$/;
const MAX_RESULTS = 10;
const MAX_PROPOSALS = 10;

const short = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);

/** The compact shape the agent sees. Owner is a display name, never an accountId. */
async function present(env: ActionEnv, decisions: Decision[]) {
  const names = await env.ownerNames(decisions.map((d) => d.owner).filter((o): o is string => Boolean(o)));
  return decisions.map((d) => ({
    id: d.id,
    title: d.title,
    statement: d.statement,
    rationale: short(d.rationale, 600),
    status: d.status,
    decidedAt: d.decidedAt,
    owner: d.owner ? (names[d.owner] ?? 'unknown user') : null,
    tags: d.tags,
    projectKey: d.projectKey,
    sourceUrl: d.source.url,
    sourceLink: sourceLink(d), // ready-made markdown link: the agent copies it as is
    supersedes: d.supersedes,
    supersededBy: d.supersededBy,
  }));
}

/** AI answers are about agreed decisions: active, or superseded (to explain what replaced them). */
const forAi = (d: Decision) => d.status === 'active' || d.status === 'superseded';

export async function searchDecisions(env: ActionEnv, input: { query?: string; tag?: string; projectKey?: string }) {
  const { layer, caller } = env;
  return layer.audited(caller, 'search-decisions', input, async () => {
    const found = await layer.search(caller, {
      query: String(input.query ?? '').slice(0, 300),
      tag: input.tag ? String(input.tag) : undefined,
      projectKey: input.projectKey ? String(input.projectKey).toUpperCase() : undefined,
      status: 'all',
    });
    const decisions = found.map((v) => v.decision).filter(forAi).slice(0, MAX_RESULTS);
    return { count: decisions.length, decisions: await present(env, decisions) };
  }, (r) => r.count);
}

export async function getDecision(env: ActionEnv, input: { id?: string }) {
  const { layer, caller } = env;
  return layer.audited(caller, 'get-decision', input, async () => {
    const id = String(input.id ?? '').trim().toUpperCase();
    if (!isDecisionId(id)) throw new ValidationError('Give a decision ID like D-007.');
    const view = await layer.get(caller, id);
    if (!forAi(view.decision)) throw new ValidationError(`${id} is ${view.decision.status}, not an agreed decision.`);
    const [decision] = await present(env, [view.decision]);
    return {
      decision,
      chain: view.chain.map((c) => ({ id: c.id, title: c.title, status: c.status, decidedAt: c.decidedAt })),
    };
  }, () => 1);
}

/**
 * Candidates for the agent to judge: related active decisions from the plain-code matcher, with
 * the issue (or text) they were compared against. The agent decides whether it's a real conflict.
 */
export async function checkConflicts(env: ActionEnv, input: { issueKey?: string; text?: string }) {
  const { layer, caller } = env;
  return layer.audited(caller, 'check-conflicts', input, async () => {
    const typedKey = String(input.issueKey ?? '').trim().toUpperCase();
    const issueKey = ISSUE_KEY.test(typedKey) ? typedKey : env.location.issueKey;
    const text = String(input.text ?? '').trim().slice(0, 5000);

    let facts: IssueFacts;
    if (issueKey) facts = await env.readIssue(issueKey);
    else if (text) facts = { id: '-', key: '(text)', projectKey: '', summary: text, description: '', labels: [], components: [] };
    else throw new ValidationError('Give a Jira issue key (like PAY-42) or the text of the plan to check.');

    const { conflicts, decidedHere } = await layer.relatedToIssue(caller, facts);
    const presented = await present(env, conflicts.map((m) => m.decision));

    // Active decisions that contradict each other, where at least one is a candidate here.
    const activeVisible = (await layer.search(caller, { status: 'active' })).map((v) => v.decision);
    const candidateIds = new Set(conflicts.map((m) => m.decision.id));
    const seen = new Set<string>();
    const inconsistencies = ledgerInconsistencies(activeVisible)
      .filter(({ a, b }) => candidateIds.has(a.id) || candidateIds.has(b.id))
      .filter(({ a, b }) => {
        const key = [a.id, b.id].sort().join('|');
        return seen.has(key) ? false : (seen.add(key), true);
      });
    const names = await env.ownerNames(inconsistencies.flatMap(({ a, b }) => [a.owner, b.owner]).filter((o): o is string => Boolean(o)));
    const ownerOf = (d: Decision) => (d.owner ? (names[d.owner] ?? 'unknown user') : null);

    return {
      checked: { issueKey: facts.key, summary: facts.summary, description: short(facts.description, 3000), labels: facts.labels },
      candidates: presented.map((d, i) => ({
        ...d,
        matchStrength: conflicts[i].strength,
        whyFlagged: explainMatch(conflicts[i]),
        mentionsRuledOutTerms: conflicts[i].contradictionHints,
      })),
      decidedOnThisIssue: decidedHere.filter(forAi).map((d) => d.id),
      ledgerInconsistencies: inconsistencies.map(({ a, b, term }) => ({
        decisions: [
          { id: a.id, title: a.title, owner: ownerOf(a) },
          { id: b.id, title: b.title, owner: ownerOf(b) },
        ],
        why: `${a.id} rules out ${term}, but ${b.id} uses it`,
      })),
      note:
        'Candidates were found by shared tags/keywords only. Give a verdict for each: aligned, contradicts or unrelated. ' +
        'Report every ledgerInconsistency as such; never explain it away.',
    };
  }, (r) => r.candidates.length);
}

export async function getPageContent(env: ActionEnv, input: { pageId?: string }) {
  const { layer, caller } = env;
  return layer.audited(caller, 'get-page-content', input, async () => {
    const typed = String(input.pageId ?? '').trim();
    const pageId = /^\d{1,20}$/.test(typed) ? typed : env.location.pageId;
    if (!pageId) throw new ValidationError('Open a Confluence page, or give its page ID.');
    const page = await env.readPage(pageId);
    const fromThisPage = (await layer.search(caller, { status: 'all' }))
      .map((v) => v.decision)
      .filter((d) => d.source.type === 'confluence-page' && d.source.id === page.id && (forAi(d) || d.status === 'pending'));
    return {
      pageId: page.id,
      title: page.title,
      url: page.url,
      text: short(page.text, 20_000),
      alreadyMarkedDecisions: page.items.map((i) => i.text),
      alreadyRecordedFromThisPage: fromThisPage.map((d) => ({ id: d.id, title: d.title, statement: d.statement, status: d.status })),
      yourJiraProjects: await layer.projectsFor(caller),
    };
  }, () => 1);
}

interface ProposalInput {
  title?: unknown;
  statement?: unknown;
  rationale?: unknown;
  tags?: unknown;
  projectKey?: unknown;
  decidedAt?: unknown;
  excerpt?: unknown;
}

/**
 * Saves AI-extracted decisions as **pending** proposals. The requesting user becomes the owner, so
 * they (or a Jira admin) approve them in the ledger. The source is where the user is (page or
 * issue), taken from the Rovo context, not from the model.
 */
export async function proposeDecisions(env: ActionEnv, input: { decisionsJson?: string; projectKey?: string }) {
  const { layer, caller } = env;
  return layer.audited(caller, 'propose-decisions', { ...input, decisionsJson: short(String(input.decisionsJson ?? ''), 500) }, async () => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(String(input.decisionsJson ?? ''));
    } catch {
      throw new ValidationError('decisionsJson must be a JSON array of decisions.');
    }
    const list = (Array.isArray(parsed) ? parsed : [parsed]) as ProposalInput[];
    if (list.length === 0) throw new ValidationError('There are no decisions to propose.');
    if (list.length > MAX_PROPOSALS) throw new ValidationError(`Propose at most ${MAX_PROPOSALS} decisions at a time.`);

    const owner = caller.kind === 'ai' ? caller.accountId : null;
    const projects = await layer.projectsFor(caller);
    const saved: { id: string; title: string; status: string; related: { id: string; relation: string; why: string }[] }[] = [];
    const failed: { title: string; error: string }[] = [];
    const skipped: { title: string; alreadyRecordedAs: string }[] = [];
    for (const p of list) {
      const projectKey = String(p.projectKey ?? input.projectKey ?? '').trim().toUpperCase();
      const draft: DecisionDraft = {
        title: String(p.title ?? ''),
        statement: String(p.statement ?? ''),
        rationale: typeof p.rationale === 'string' ? p.rationale : '',
        tags: Array.isArray(p.tags) ? p.tags.map(String) : typeof p.tags === 'string' ? p.tags : [],
        decidedAt: typeof p.decidedAt === 'string' ? p.decidedAt : undefined,
        projectKey,
        owner,
        source: sourceFromLocation(env.location, typeof p.excerpt === 'string' ? p.excerpt : ''),
      };
      try {
        if (!projectKey) throw new ValidationError(`Ask the user which Jira project this belongs to. Their projects: ${projects.join(', ') || 'none'}.`);
        if (!projects.includes(projectKey)) {
          throw new ValidationError(`Project ${projectKey} doesn't exist or the user can't access it. Their projects: ${projects.join(', ') || 'none'}.`);
        }
        const checks = await layer.checkDraft(caller, { ...draft, tags: normalizeTags(draft.tags) });
        const duplicate = checks.find((c) => c.relation === 'duplicate');
        if (duplicate) {
          skipped.push({ title: draft.title, alreadyRecordedAs: duplicate.decision.id });
          continue;
        }
        const d = await layer.propose(caller, draft);
        saved.push({
          id: d.id,
          title: d.title,
          status: d.status,
          related: checks.map((c) => ({ id: c.decision.id, relation: c.relation, why: c.why })),
        });
      } catch (err) {
        if (!(err instanceof ValidationError) && !(err instanceof AccessDeniedError && err.reason === 'project-not-visible')) throw err;
        failed.push({ title: draft.title || '(untitled)', error: err.message });
      }
    }
    return {
      saved,
      skipped,
      failed,
      note:
        saved.some((s) => s.id === 'queued')
          ? 'Saved as pending proposals. They get their D-number and appear under Pending approval when the Decision Memory ledger is next opened in Jira.'
          : 'Saved as pending proposals. The owner approves them in Jira → Apps → Decision Memory → Pending approval.',
    };
  }, (r) => r.saved.length, { writes: true });
}

function sourceFromLocation(location: ActionLocation, excerpt: string): Partial<DecisionSource> {
  if (location.pageId) return { type: 'confluence-page', id: location.pageId, url: httpsOrNull(location.pageUrl), excerpt };
  if (location.issueId) return { type: 'jira-issue', id: location.issueId, url: httpsOrNull(location.issueUrl), excerpt };
  return { type: 'manual', excerpt };
}

const httpsOrNull = (url?: string) => (url && url.startsWith('https://') ? url : null);
