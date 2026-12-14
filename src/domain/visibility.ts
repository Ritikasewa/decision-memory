/**
 * Read filtering, as a pure function. The access layer first collects facts about what the caller
 * can see (projects and source pages/issues, via REST calls), then this decides what to return.
 *
 * Rules:
 * 1. AI callers never see restricted decisions.
 * 2. The caller must be able to browse the decision's Jira project.
 * 3. The caller must be able to see the source (Confluence page or Jira issue), if it has one.
 * 4. If a check could not be made ("unknown"), AI callers fail closed. A human sees it only if they
 *    own the decision, with a warning label.
 */
import type { Caller, Decision } from './types';

export type Access = 'yes' | 'no' | 'unknown';

export interface VisibilityFacts {
  projects: Record<string, Access>; // projectKey → can browse?
  sources: Record<string, Access>; // sourceKey(decision) → can see the source?
}

export interface VisibleDecision {
  decision: Decision;
  unverifiedSource: boolean;
}

/** Key used in VisibilityFacts.sources, e.g. "confluence-page:12345". Null = nothing to check. */
export function sourceKey(d: Pick<Decision, 'source'>): string | null {
  if (d.source.type === 'manual' || !d.source.id) return null;
  return `${d.source.type}:${d.source.id}`;
}

export function filterVisible(decisions: Decision[], caller: Caller, facts: VisibilityFacts): VisibleDecision[] {
  const out: VisibleDecision[] = [];
  for (const decision of decisions) {
    if (caller.kind === 'ai' && decision.restricted) continue;

    const project = facts.projects[decision.projectKey] ?? 'unknown';
    if (project !== 'yes') continue; // project scope is never relaxed, for anyone

    const key = sourceKey(decision);
    const source: Access = key ? (facts.sources[key] ?? 'unknown') : 'yes';
    if (source === 'yes') {
      out.push({ decision, unverifiedSource: false });
    } else if (source === 'unknown' && caller.kind === 'human' && decision.owner === caller.accountId) {
      out.push({ decision, unverifiedSource: true });
    }
  }
  return out;
}
