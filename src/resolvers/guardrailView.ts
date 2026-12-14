/**
 * What the issue panel shows, built from the access layer's result. Pure (no Forge imports),
 * so it is unit-tested.
 */
import { explainMatch, type Match } from '../domain/matching';
import type { Decision } from '../domain/types';

export interface GuardrailCard {
  id: string;
  title: string;
  statement: string;
  owner: string | null; // accountId (kept for older panels that render <User>)
  ownerName: string | null; // display name, or null when the decision has no owner
  decidedAt: string;
  status: Decision['status'];
  sourceUrl: string | null;
  sourceType: Decision['source']['type'];
  sourceId: string | null; // Confluence page ID: the panel asks Teamwork Graph who worked on it
  score: number;
  strength: 'strong' | 'related' | 'decided-here';
  why: string;
}

export interface GuardrailViewModel {
  issueKey: string;
  conflicts: GuardrailCard[]; // strong matches: the yellow warning, the count and the badge
  related: GuardrailCard[]; // weaker matches: "Related decisions (not yet checked)"
  decidedHere: GuardrailCard[]; // logged from this issue: its own record, not a conflict
  /** @deprecated strong + related; kept so a panel bundle cached by Jira still renders */
  matches: GuardrailCard[];
}

const card = (d: Decision, names: Record<string, string>, m?: Match): GuardrailCard => ({
  id: d.id,
  title: d.title,
  statement: d.statement,
  owner: d.owner,
  ownerName: d.owner ? (names[d.owner] ?? 'Unknown user') : null,
  decidedAt: d.decidedAt,
  status: d.status,
  sourceUrl: d.source.url,
  sourceType: d.source.type,
  sourceId: d.source.id,
  score: m?.score ?? 0,
  strength: m?.strength ?? 'decided-here',
  why: m ? explainMatch(m) : '',
});

export function guardrailView(
  issueKey: string,
  result: { conflicts: Match[]; decidedHere: Decision[] },
  names: Record<string, string>,
): GuardrailViewModel {
  const cards = result.conflicts.map((m) => card(m.decision, names, m));
  return {
    issueKey,
    conflicts: cards.filter((c) => c.strength === 'strong'),
    related: cards.filter((c) => c.strength === 'related'),
    decidedHere: result.decidedHere.map((d) => card(d, names)),
    matches: cards,
  };
}

/** Status shown on the collapsed panel. Short, so the header isn't truncated. */
export function guardrailStatusFor(strongCount: number, relatedCount = 0) {
  if (strongCount > 0) {
    const label = strongCount === 1 ? '1 warning' : `${strongCount} warnings`;
    return { status: { type: 'lozenge', value: { label, type: 'moved' } } };
  }
  if (relatedCount > 0) return { status: { type: 'lozenge', value: { label: `${relatedCount} related`, type: 'default' } } };
  return { status: { type: 'lozenge', value: { label: 'No conflicts', type: 'success' } } };
}
