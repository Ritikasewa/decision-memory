/**
 * Trigger on issue created / updated. Re-runs the matcher and caches the result as
 * `match:<issueId>` (plain KVS). The issue panel always computes matches live, so the demo never
 * waits for this (events can take up to 3 minutes). The cache is the hook for the optional
 * "guardrail comment" setting, which is built last.
 *
 * Runs as the app with no user, so it never returns anything to anyone: it only writes the cache.
 */
import { kvs } from '@forge/kvs';
import { matchIssue } from '../domain/matching';
import { fetchIssueFacts, IssueNotVisibleError } from '../integrations/jira';
import { kvsDecisionRepo } from '../store/decisions';

const RELEVANT_FIELDS = new Set(['summary', 'description', 'labels', 'Component', 'components']);

interface IssueEvent {
  eventType: string;
  issue: { id: string; key: string };
  changelog?: { items?: { field?: string; fieldId?: string }[] };
}

export interface CachedMatch {
  issueKey: string;
  decisionIds: string[];
  scores: number[];
  computedAt: number;
}

export async function issueChanged(event: IssueEvent): Promise<void> {
  if (event.eventType === 'avi:jira:updated:issue') {
    const items = event.changelog?.items ?? [];
    const relevant = items.some((i) => RELEVANT_FIELDS.has(i.fieldId ?? '') || RELEVANT_FIELDS.has(i.field ?? ''));
    if (!relevant) return; // a status change or assignee change can't create a new conflict
  }

  try {
    const issue = await fetchIssueFacts(event.issue.id, 'app');
    const matches = matchIssue(issue, await kvsDecisionRepo.listAll());
    const cached: CachedMatch = {
      issueKey: issue.key,
      decisionIds: matches.map((m) => m.decision.id),
      scores: matches.map((m) => m.score),
      computedAt: Date.now(),
    };
    await kvs.set(`match:${issue.id}`, cached);
    console.log(`guardrail: ${issue.key} → ${cached.decisionIds.join(', ') || 'no related decisions'}`);
  } catch (err) {
    if (err instanceof IssueNotVisibleError) return;
    console.error('guardrail trigger failed', String(err));
  }
}
