/**
 * In-memory search over the ledger. Forge storage has no full-text search, so we load the relevant
 * decisions and rank them here (fine for hundreds to low thousands of decisions per site).
 */
import { decisionWords } from './matching';
import { tokenize } from './text';
import type { Decision } from './types';

export interface SearchFilter {
  query?: string;
  /** 'current' = active + pending (the ledger's default view). */
  status?: Decision['status'] | 'all' | 'current';
  tag?: string;
  projectKey?: string;
}

export function searchDecisions(decisions: Decision[], filter: SearchFilter): Decision[] {
  const tag = filter.tag?.trim().toLowerCase();
  const project = filter.projectKey?.trim().toUpperCase();
  const queryTokens = tokenize(filter.query ?? '');
  const idQuery = (filter.query ?? '').trim().toUpperCase();

  const scored: { d: Decision; score: number }[] = [];
  for (const d of decisions) {
    if (filter.status === 'current') {
      if (d.status !== 'active' && d.status !== 'pending') continue;
    } else if (filter.status && filter.status !== 'all' && d.status !== filter.status) continue;
    if (tag && !d.tags.includes(tag)) continue;
    if (project && d.projectKey !== project) continue;

    let score = 0;
    if (queryTokens.length || idQuery) {
      if (idQuery && d.id === idQuery) score += 100;
      const words = decisionWords(d);
      for (const t of queryTokens) if (words.has(t)) score += d.tags.includes(t) ? 3 : 1;
      if (score === 0) continue;
    }
    scored.push({ d, score });
  }
  // Best match first; otherwise newest first (D-012 before D-011), so the order is predictable.
  return scored.sort((a, b) => b.score - a.score || idNumber(b.d.id) - idNumber(a.d.id)).map((s) => s.d);
}

const idNumber = (id: string) => Number(id.replace(/^D-/, '')) || 0;
