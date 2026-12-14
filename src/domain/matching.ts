/**
 * The guardrail matcher: which active decisions are related to a Jira issue (or to a new decision
 * being written)? Plain code, no AI. Keywords can't tell "agrees" from "contradicts", so the result
 * is only ever "related" or "strong"; the agree/contradict verdict comes from the Rovo agent.
 *
 * Evidence, per decision:
 *  - tags that equal an issue label or component;
 *  - shared words, weighted by rarity (idf: a word in few decisions counts more) and with generic
 *    software words ("service", "setup", …) weighted low;
 *  - "meaningful" shared words: not generic and not in more than half the decisions;
 *  - contradiction hints: the issue mentions something the decision explicitly rules out
 *    ("PostgreSQL, not MongoDB"), or the issue rules out something the decision chose.
 *
 *  strong  = contradiction hint + another shared word, or tag + meaningful word, or ≥ 3 meaningful words
 *  related = strong, or ≥ 2 meaningful words, or 1 meaningful + 1 other shared word, or a contradiction hint
 * A single word never matches. Words from labels count only as tag matches, not twice.
 */
import { GENERIC_WORDS, ruledOutTerms, tokenize } from './text';
import type { Decision } from './types';

export interface IssueFacts {
  id: string;
  key: string;
  projectKey: string;
  summary: string;
  description: string; // plain text
  labels: string[];
  components: string[];
}

export type MatchStrength = 'strong' | 'related';

export interface Match {
  decision: Decision;
  strength: MatchStrength;
  score: number;
  matchedTags: string[]; // decision tags equal to an issue label/component
  sharedWords: string[]; // meaningful shared words first, then the rest
  contradictionHints: string[]; // e.g. ["mongodb"]: the issue mentions what the decision rules out
  sameProject: boolean;
}

export const MAX_MATCHES = 5;

/** Labels and tags are compared in the same normalised form as words ("Payments" = "payment"). */
const norm = (s: string) => tokenize(s.replace(/[-_.]/g, ' ')).join(' ');

/** The words of a decision, recomputed so tokenizer improvements (aliases) apply to old records. */
export function decisionWords(d: Decision): Set<string> {
  return new Set(tokenize([d.title, d.statement, d.rationale, d.tags.join(' ')].join(' ')));
}

/** Was this decision recorded *from* this issue (the "Log as decision" action)? Then it isn't a conflict. */
export function isDecidedOnIssue(d: Decision, issue: Pick<IssueFacts, 'id'>): boolean {
  return d.source.type === 'jira-issue' && d.source.id === issue.id;
}

export function matchIssue(issue: IssueFacts, decisions: Decision[]): Match[] {
  const active = decisions.filter((d) => d.status === 'active' && !isDecidedOnIssue(d, issue));
  if (active.length === 0) return [];

  const issueText = `${issue.summary}\n${issue.description}`;
  const issueWords = new Set(tokenize(issueText)); // summary + description only
  const issueTags = new Set([...issue.labels, ...issue.components].map(norm).filter(Boolean));
  const issueRulesOut = ruledOutTerms(issueText);

  // Document frequency: in how many active decisions does each word appear?
  const words = active.map(decisionWords);
  const df = new Map<string, number>();
  for (const set of words) for (const w of set) df.set(w, (df.get(w) ?? 0) + 1);
  const n = active.length;
  const idf = (w: string) => 1 + Math.log((n + 1) / ((df.get(w) ?? 0) + 1));
  const weight = (w: string) => idf(w) * (GENERIC_WORDS.has(w) ? 0.3 : 1);
  // With very few decisions every word looks common, so the "more than half" rule starts at 4.
  const meaningful = (w: string) => !GENERIC_WORDS.has(w) && (n < 4 || (df.get(w) ?? 0) / n <= 0.5);

  const matches: Match[] = [];
  active.forEach((decision, i) => {
    const mine = words[i];
    const matchedTags = decision.tags.filter((t) => issueTags.has(norm(t)));
    const shared = [...mine].filter((w) => issueWords.has(w));

    const decisionRulesOut = ruledOutTerms(`${decision.title}. ${decision.statement}`);
    const hints = new Set<string>();
    for (const t of decisionRulesOut) if (issueWords.has(t)) hints.add(t); // issue uses what we ruled out
    for (const t of issueRulesOut) if (mine.has(t) && !decisionRulesOut.has(t)) hints.add(t); // issue drops what we chose

    const meaningfulShared = shared.filter((w) => meaningful(w) && !hints.has(w));
    const otherShared = shared.filter((w) => !hints.has(w));
    const strong =
      (hints.size > 0 && otherShared.length > 0) ||
      (matchedTags.length > 0 && meaningfulShared.length > 0) ||
      meaningfulShared.length >= 3;
    const related =
      strong || meaningfulShared.length >= 2 || (meaningfulShared.length >= 1 && otherShared.length >= 2) || hints.size > 0;
    if (!related) return;

    const sameProject = decision.projectKey === issue.projectKey;
    const score =
      4 * hints.size + 3 * matchedTags.length + shared.reduce((sum, w) => sum + weight(w), 0) + (sameProject ? 1 : 0);
    matches.push({
      decision,
      strength: strong ? 'strong' : 'related',
      score: Math.round(score * 100) / 100,
      matchedTags,
      sharedWords: [...meaningfulShared.sort((a, b) => idf(b) - idf(a)), ...otherShared.filter((w) => !meaningfulShared.includes(w))],
      contradictionHints: [...hints],
      sameProject,
    });
  });

  return matches
    .sort((a, b) => Number(b.strength === 'strong') - Number(a.strength === 'strong') || b.score - a.score)
    .slice(0, MAX_MATCHES * 2);
}

/** A short human explanation: "mentions mongodb, which the decision rules out · tag: payments · words: payment". */
export function explainMatch(m: Pick<Match, 'matchedTags' | 'sharedWords' | 'sameProject' | 'contradictionHints'>): string {
  const parts: string[] = [];
  if (m.contradictionHints.length) parts.push(`mentions ${m.contradictionHints.join(', ')}, which the decision rules out`);
  if (m.matchedTags.length) parts.push(`tag: ${m.matchedTags.join(', ')}`);
  const words = m.sharedWords.filter((w) => !m.contradictionHints.includes(w));
  if (words.length) parts.push(`words: ${words.slice(0, 5).join(', ')}`);
  if (m.sameProject) parts.push('same project');
  return parts.join(' · ');
}

// ---------- checking a new decision against the ledger ----------

export type DraftRelation = 'duplicate' | 'possible-contradiction' | 'related';

export interface DraftCheck {
  decision: Decision;
  relation: DraftRelation;
  why: string;
}

export interface DraftLike {
  title: string;
  statement: string;
  rationale?: string;
  tags?: string[];
  projectKey?: string;
}

/** Jaccard similarity of two word sets (1 = same words). */
function similarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let both = 0;
  for (const w of a) if (b.has(w)) both++;
  return both / (a.size + b.size - both);
}

export const DUPLICATE_SIMILARITY = 0.75;

/**
 * Before a decision is saved or approved: which active decisions does it duplicate, possibly
 * contradict, or relate to? Plain code; "possible-contradiction" only means a ruled-out term is
 * involved. A person (or the Rovo agent) decides what to do.
 */
export function checkDraft(draft: DraftLike, decisions: Decision[], excludeIds: string[] = []): DraftCheck[] {
  const candidates = decisions.filter((d) => d.status === 'active' && !excludeIds.includes(d.id));
  const draftCore = new Set(tokenize(`${draft.title} ${draft.statement}`));
  const results = new Map<string, DraftCheck>();

  for (const d of candidates) {
    const sim = similarity(draftCore, new Set(tokenize(`${d.title} ${d.statement}`)));
    if (sim >= DUPLICATE_SIMILARITY) {
      results.set(d.id, { decision: d, relation: 'duplicate', why: `same wording (${Math.round(sim * 100)}% of the words)` });
    }
  }

  const asIssue: IssueFacts = {
    id: '(draft)',
    key: '(draft)',
    projectKey: draft.projectKey ?? '',
    summary: draft.title,
    description: `${draft.statement}\n${draft.rationale ?? ''}`,
    labels: draft.tags ?? [],
    components: [],
  };
  for (const m of matchIssue(asIssue, candidates)) {
    if (results.has(m.decision.id)) continue;
    results.set(m.decision.id, {
      decision: m.decision,
      relation: m.contradictionHints.length ? 'possible-contradiction' : 'related',
      why: explainMatch(m),
    });
  }

  const order: Record<DraftRelation, number> = { duplicate: 0, 'possible-contradiction': 1, related: 2 };
  return [...results.values()].sort((a, b) => order[a.relation] - order[b.relation]).slice(0, MAX_MATCHES);
}

/**
 * Pairs of active decisions that contradict each other (one rules out what the other chose, on
 * the same subject). Reported to the agent as a ledger inconsistency, never explained away.
 */
export function ledgerInconsistencies(decisions: Decision[]): { a: Decision; b: Decision; term: string }[] {
  const active = decisions.filter((d) => d.status === 'active');
  const found: { a: Decision; b: Decision; term: string }[] = [];
  for (const a of active) {
    const rulesOut = ruledOutTerms(`${a.title}. ${a.statement}`);
    if (rulesOut.size === 0) continue;
    const aWords = decisionWords(a);
    for (const b of active) {
      if (a.id === b.id) continue;
      const bWords = decisionWords(b);
      const bRulesOut = ruledOutTerms(`${b.title}. ${b.statement}`);
      const term = [...rulesOut].find((t) => bWords.has(t) && !bRulesOut.has(t));
      // Same subject too: at least one other shared, non-generic word.
      const sameSubject = [...aWords].some((w) => w !== term && bWords.has(w) && !GENERIC_WORDS.has(w));
      if (term && sameSubject) found.push({ a, b, term });
    }
  }
  return found;
}
