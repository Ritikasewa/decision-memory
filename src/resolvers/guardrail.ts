/**
 * Resolver functions for the issue guardrail panel (jira:issueContext) and the
 * "Log as decision" issue action (jira:issueAction).
 *
 * The issue always comes from the Forge context (context.extension.issue), never from the payload,
 * and is read "as the user", so Jira itself confirms the user may see it.
 */
import type Resolver from '@forge/resolver';
import { accessLayerForRequest } from '../access';
import { ValidationError } from '../domain/decision';
import type { DecisionDraft } from '../domain/types';
import { displayNames, fetchIssueFacts } from '../integrations/jira';
import { handle } from './common';
import { guardrailStatusFor, guardrailView } from './guardrailView';
import { browsableProjects } from './ledger';

function contextIssueId(context: Record<string, any>): string {
  const id = context.extension?.issue?.id;
  if (!id) throw new ValidationError('Open this from a Jira issue.');
  return String(id);
}

export function defineGuardrail(resolver: Resolver) {
  /** Related active decisions for the issue being viewed (plus the ones logged from it). */
  resolver.define(
    'guardrail',
    handle(async (p: { ui?: string }, caller, context) => {
      if (!p.ui) console.warn('guardrail: called by an old cached panel bundle (no ui marker)');
      const issue = await fetchIssueFacts(contextIssueId(context), 'user');
      const result = await accessLayerForRequest().relatedToIssue(caller, issue);
      const owners = [...result.conflicts.map((m) => m.decision.owner), ...result.decidedHere.map((d) => d.owner)];
      const names = await displayNames(owners.filter((o): o is string => Boolean(o)));
      return guardrailView(issue.key, result, names);
    }),
  );

  /** What the "Log as decision" form needs: the issue summary and the user's projects. */
  resolver.define(
    'issueForLogging',
    handle(async (_p, _caller, context) => {
      const issue = await fetchIssueFacts(contextIssueId(context), 'user');
      return {
        issueKey: issue.key,
        summary: issue.summary,
        description: issue.description.slice(0, 2000),
        projectKey: issue.projectKey,
        labels: issue.labels,
        projects: await browsableProjects(),
      };
    }),
  );

  /** Logs a decision whose source is the issue being viewed. */
  resolver.define(
    'logFromIssue',
    handle(async (p: { draft: DecisionDraft; issueUrl?: string; supersedeId?: string }, caller, context) => {
      const issue = await fetchIssueFacts(contextIssueId(context), 'user');
      const url = typeof p.issueUrl === 'string' && p.issueUrl.startsWith('https://') && p.issueUrl.endsWith(`/browse/${issue.key}`)
        ? p.issueUrl
        : null;
      const draft: DecisionDraft = {
        ...p.draft,
        source: { type: 'jira-issue', id: issue.id, url, excerpt: `${issue.key}: ${issue.summary}` },
      };
      // "Save as superseding D-0xx": the person chose to replace a decision this one contradicts.
      if (p.supersedeId) return accessLayerForRequest().supersede(caller, String(p.supersedeId), draft);
      return accessLayerForRequest().propose(caller, draft, 'ui');
    }),
  );
}

/**
 * Badge on the collapsed panel ("dynamicProperties"): how many related decisions this user can see.
 * If anything fails we show no badge rather than a wrong one.
 */
export async function guardrailStatus(payload: { extension?: { issue?: { id?: string } } }, context: Record<string, any>) {
  const accountId = context?.principal?.accountId ?? context?.accountId;
  const issueId = payload?.extension?.issue?.id;
  if (!accountId || !issueId) return {};
  try {
    const issue = await fetchIssueFacts(String(issueId), 'user');
    const { conflicts } = await accessLayerForRequest().relatedToIssue({ kind: 'human', channel: 'ui', accountId }, issue);
    const strong = conflicts.filter((m) => m.strength === 'strong').length;
    return guardrailStatusFor(strong, conflicts.length - strong);
  } catch (err) {
    console.warn('guardrail badge unavailable', String(err));
    return {};
  }
}
