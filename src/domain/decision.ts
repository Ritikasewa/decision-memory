/**
 * The decision state machine, as pure functions.
 *
 *   pending ──approve──▶ active ──supersede──▶ superseded
 *      └─────reject────▶ rejected
 *
 * Who may do what is decided in policy.ts. This file only knows what is a valid change.
 */
import { normalizeTags, tokenize } from './text';
import type { Decision, DecisionDraft, DecisionStatus, HistoryEntry } from './types';

export const LIMITS = {
  title: 200,
  statement: 2000,
  rationale: 4000,
  excerpt: 500,
  history: 50,
};

const PROJECT_KEY = /^[A-Z][A-Z0-9_]{0,19}$/;
const ACCOUNT_ID = /^[a-zA-Z0-9:_-]{1,128}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DECISION_ID = /^D-\d{3,}$/;

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

export function isDecisionId(id: unknown): id is string {
  return typeof id === 'string' && DECISION_ID.test(id);
}

export function formatDecisionId(n: number): string {
  return `D-${String(n).padStart(3, '0')}`;
}

export function isAccountId(value: unknown): value is string {
  return typeof value === 'string' && ACCOUNT_ID.test(value);
}

/** Checks and cleans a draft. Throws ValidationError with a message a user can act on. */
/** A draft after validation: every field present and cleaned. */
export type ValidDraft = Pick<
  Decision,
  'title' | 'statement' | 'rationale' | 'owner' | 'decidedAt' | 'tags' | 'projectKey' | 'restricted' | 'supersedes' | 'source'
>;

export function validateDraft(draft: DecisionDraft, today: string): ValidDraft {
  const title = clean(draft?.title, LIMITS.title);
  const statement = clean(draft?.statement, LIMITS.statement);
  if (!title) throw new ValidationError('A title is required.');
  if (!statement) throw new ValidationError('A decision statement is required.');

  const projectKey = String(draft.projectKey ?? '').trim().toUpperCase();
  if (!PROJECT_KEY.test(projectKey)) throw new ValidationError('Choose a valid Jira project.');

  const owner = draft.owner ? String(draft.owner) : null;
  if (owner && !isAccountId(owner)) throw new ValidationError('The owner is not a valid user.');

  const decidedAt = draft.decidedAt ? String(draft.decidedAt).slice(0, 10) : today;
  if (!ISO_DATE.test(decidedAt)) throw new ValidationError('The decision date must be YYYY-MM-DD.');

  const supersedes = draft.supersedes ?? null;
  if (supersedes !== null && !isDecisionId(supersedes)) {
    throw new ValidationError('"Supersedes" must be a decision ID like D-007.');
  }

  const s = draft.source ?? {};
  const sourceType = (s.type ?? 'manual') as Decision['source']['type'];
  if (!['confluence-page', 'jira-issue', 'jira-comment', 'manual'].includes(sourceType)) {
    throw new ValidationError('Unknown source type.');
  }
  const url = s.url ? String(s.url) : null;
  if (url && !/^https:\/\//.test(url)) throw new ValidationError('Source links must start with https://');

  return {
    title,
    statement,
    rationale: clean(draft.rationale, LIMITS.rationale),
    owner,
    decidedAt,
    tags: normalizeTags(draft.tags),
    projectKey,
    restricted: Boolean(draft.restricted),
    supersedes,
    source: {
      type: sourceType,
      id: s.id ? String(s.id).slice(0, 100) : null,
      url,
      excerpt: clean(s.excerpt, LIMITS.excerpt),
      ...(s.localId ? { localId: String(s.localId).slice(0, 100) } : {}),
    },
  };
}

export interface NewDecisionInput {
  id: string;
  draft: DecisionDraft;
  status: 'pending' | 'active';
  createdBy: string;
  createdVia: Decision['createdVia'];
  onBehalfOf?: string;
  now: number;
}

/** Builds a complete Decision from a validated draft. */
export function buildDecision(input: NewDecisionInput): Decision {
  const today = new Date(input.now).toISOString().slice(0, 10);
  const d = validateDraft(input.draft, today);
  const decision: Decision = {
    id: input.id,
    title: d.title,
    statement: d.statement,
    rationale: d.rationale,
    owner: d.owner,
    decidedAt: d.decidedAt,
    status: input.status,
    supersedes: d.supersedes,
    supersededBy: null,
    tags: d.tags,
    projectKey: d.projectKey,
    restricted: d.restricted,
    source: d.source,
    createdBy: input.createdBy,
    ...(input.onBehalfOf ? { onBehalfOf: input.onBehalfOf } : {}),
    createdVia: input.createdVia,
    approvedBy: input.status === 'active' ? (input.onBehalfOf ?? input.createdBy) : null,
    createdAt: input.now,
    updatedAt: input.now,
    searchText: '',
    history: [{ at: input.now, by: input.createdBy, action: input.status === 'active' ? 'created' : 'proposed' }],
  };
  decision.searchText = computeSearchText(decision);
  return decision;
}

export function computeSearchText(d: Pick<Decision, 'title' | 'statement' | 'rationale' | 'tags'>): string {
  return tokenize([d.title, d.statement, d.rationale, d.tags.join(' ')].join(' ')).join(' ');
}

/** pending → active */
export function approve(d: Decision, by: string, now: number): Decision {
  requireStatus(d, ['pending'], 'approve');
  return withHistory({ ...d, status: 'active', approvedBy: by, updatedAt: now }, { at: now, by, action: 'approved' });
}

/** pending → rejected */
export function reject(d: Decision, by: string, now: number, note?: string): Decision {
  requireStatus(d, ['pending'], 'reject');
  return withHistory({ ...d, status: 'rejected', updatedAt: now }, { at: now, by, action: 'rejected', note });
}

/** active → withdrawn: the owner retires a decision that should never have been recorded. */
export function withdraw(d: Decision, by: string, now: number, reason: string): Decision {
  requireStatus(d, ['active'], 'withdraw');
  const why = clean(reason, 500);
  if (why.length < 3) throw new ValidationError('Say why you are withdrawing this decision.');
  return withHistory({ ...d, status: 'withdrawn', updatedAt: now }, { at: now, by, action: 'withdrawn', note: why });
}

/** active → superseded, pointing at the replacement */
export function markSuperseded(d: Decision, replacementId: string, by: string, now: number): Decision {
  requireStatus(d, ['active'], 'supersede');
  return withHistory(
    { ...d, status: 'superseded', supersededBy: replacementId, updatedAt: now },
    { at: now, by, action: 'superseded', note: `by ${replacementId}` },
  );
}

/** The wording fields an owner may correct in place (typos, clarity). Anything else needs a supersede. */
export interface WordingEdit {
  title?: string;
  statement?: string;
  rationale?: string;
  tags?: string[] | string;
}

/**
 * Corrects the wording of an active or pending decision without changing what was decided.
 * The previous wording is kept in the history note so the record stays honest.
 */
export function editWording(d: Decision, edit: WordingEdit, by: string, now: number): Decision {
  requireStatus(d, ['active', 'pending'], 'edit');
  const next = {
    title: edit.title === undefined ? d.title : clean(edit.title, LIMITS.title),
    statement: edit.statement === undefined ? d.statement : clean(edit.statement, LIMITS.statement),
    rationale: edit.rationale === undefined ? d.rationale : clean(edit.rationale, LIMITS.rationale),
    tags: edit.tags === undefined ? d.tags : normalizeTags(edit.tags),
  };
  if (!next.title) throw new ValidationError('A title is required.');
  if (!next.statement) throw new ValidationError('A decision statement is required.');

  const changed = (Object.keys(next) as (keyof typeof next)[]).filter(
    (k) => JSON.stringify(next[k]) !== JSON.stringify(d[k]),
  );
  if (changed.length === 0) throw new ValidationError('Nothing changed.');

  const before = changed
    .map((k) => `${k}: "${Array.isArray(d[k]) ? (d[k] as string[]).join(', ') : d[k]}"`)
    .join('; ');
  const updated = { ...d, ...next, updatedAt: now };
  updated.searchText = computeSearchText(updated);
  return withHistory(updated, { at: now, by, action: 'edited', note: `was ${before}`.slice(0, 500) });
}

/** Appends a history entry and keeps only the newest LIMITS.history entries. */
export function withHistory(d: Decision, entry: HistoryEntry): Decision {
  const history = [...d.history, entry].slice(-LIMITS.history);
  return { ...d, history };
}

function requireStatus(d: Decision, allowed: DecisionStatus[], verb: string) {
  if (!allowed.includes(d.status)) {
    throw new ValidationError(`Can't ${verb} ${d.id}: it is ${d.status}.`);
  }
}

function clean(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}
