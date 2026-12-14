/**
 * Forge entry points for the Rovo agent's actions (manifest `action` → `function` → these handlers).
 *
 * Each one: builds the AI caller from the Forge context (never from inputs), picks the right access
 * layer for the product Rovo was opened in (Jira: the ledger; Confluence: the AI snapshot), runs the
 * handler, and turns errors into a short message the agent can relay.
 */
import { AccessDeniedError } from '../access/accessLayer';
import { accessLayerForProduct } from '../access';
import { ValidationError } from '../domain/decision';
import type { Caller } from '../domain/types';
import { fetchPageForImport } from '../integrations/confluence';
import { displayNames, fetchIssueFacts } from '../integrations/jira';
import * as handlers from './handlers';
import { productOf, sharesJiraStorage } from './routing';
import type { ActionEnv, ActionLocation } from './handlers';

interface ActionPayload {
  context?: {
    jira?: { issueKey?: unknown; issueId?: unknown; url?: unknown };
    confluence?: { contentId?: unknown; url?: unknown };
  };
  [input: string]: unknown;
}

type Channel = 'rovo' | 'mcp';

/** The person the agent acts for, from the Forge context. No accountId → the access layer refuses. */
function aiCaller(context: Record<string, any>, channel: Channel): Caller {
  const accountId = context?.principal?.accountId ?? context?.accountId ?? null;
  return { kind: 'ai', channel, accountId: typeof accountId === 'string' && accountId ? accountId : null, agent: `agent:${channel}` };
}

function locationOf(payload: ActionPayload): ActionLocation {
  const str = (v: unknown) => (v === undefined || v === null || v === '' ? undefined : String(v));
  const jira = payload.context?.jira;
  const confluence = payload.context?.confluence;
  return {
    issueKey: str(jira?.issueKey),
    issueId: str(jira?.issueId),
    issueUrl: str(jira?.url),
    pageId: str(confluence?.contentId),
    pageUrl: str(confluence?.url),
  };
}

function envFor(payload: ActionPayload, context: Record<string, any>, channel: Channel): ActionEnv {
  return {
    layer: accessLayerForProduct(sharesJiraStorage(context) ? 'jira' : 'confluence'),
    caller: aiCaller(context, channel),
    location: locationOf(payload),
    readIssue: (key) => fetchIssueFacts(key, 'user'),
    readPage: (id) => fetchPageForImport(id),
    ownerNames: (ids) => displayNames(ids),
  };
}

/** Wraps a handler: known errors become `{ error }` for the agent; unknown ones are logged. */
function action<I>(channel: Channel, run: (env: ActionEnv, input: I) => Promise<unknown>) {
  return async (payload: ActionPayload, context: Record<string, any>) => {
    const ctx = context ?? {};
    console.log(`${channel} call: invoked from ${productOf(ctx)}, ledger ${sharesJiraStorage(ctx) ? 'direct' : 'bridge'}`);
    try {
      return await run(envFor(payload ?? {}, context ?? {}, channel), (payload ?? {}) as I);
    } catch (err) {
      if (err instanceof ValidationError || err instanceof AccessDeniedError) return { error: err.message };
      console.error(`action failed (${channel})`, String(err));
      return { error: 'Decision Memory could not complete this request. Please try again.' };
    }
  };
}

export const searchDecisionsAction = action('rovo', handlers.searchDecisions);
export const getDecisionAction = action('rovo', handlers.getDecision);
export const checkConflictsAction = action('rovo', handlers.checkConflicts);
export const getPageContentAction = action('rovo', handlers.getPageContent);
export const proposeDecisionsAction = action('rovo', handlers.proposeDecisions);

// The same handlers as MCP tools (rovo:mcp). Separate keys are the only way to tell the audit log
// that a call came from an external MCP client rather than Rovo.
export const mcpSearchDecisions = action('mcp', handlers.searchDecisions);
export const mcpGetDecision = action('mcp', handlers.getDecision);
export const mcpCheckConflicts = action('mcp', handlers.checkConflicts);
export const mcpProposeDecisions = action('mcp', handlers.proposeDecisions);

