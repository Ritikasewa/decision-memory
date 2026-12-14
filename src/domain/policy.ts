/**
 * Access rules: who may do which operation. Pure functions, unit-tested.
 *
 * | Operation                  | Human (UI)                              | AI (Rovo / MCP)            |
 * |----------------------------|-----------------------------------------|----------------------------|
 * | read (search/get/check)    | yes, scoped to what they can see        | yes, scoped, no restricted |
 * | propose / log              | active if they own it, else pending     | always pending             |
 * | approve / reject           | owner of the decision, or Jira admin    | never                      |
 * | supersede                  | owner of the old decision, or Jira admin| never                      |
 * | edit (wording only)        | owner of the decision, or Jira admin    | never                      |
 * | withdraw (active, + reason)| owner of the decision, or Jira admin    | never                      |
 */
import type { Caller, Decision } from './types';

export type Operation = 'read' | 'propose' | 'approve' | 'reject' | 'supersede' | 'edit' | 'withdraw';

export interface PolicyResult {
  allowed: boolean;
  reason: string;
}

const ok: PolicyResult = { allowed: true, reason: 'ok' };
const deny = (reason: string): PolicyResult => ({ allowed: false, reason });

export function checkPolicy(
  op: Operation,
  caller: Caller,
  decision: Decision | null,
  isJiraAdmin: boolean,
): PolicyResult {
  if (op === 'read' || op === 'propose') {
    if (caller.kind === 'ai' && !caller.accountId) return deny('no-principal');
    return ok;
  }

  // Every state change below needs a human. Defense in depth: no AI tool exists for these.
  if (caller.kind === 'ai') return deny('write-denied-for-ai');
  if (!decision) return deny('not-found');
  if (isJiraAdmin) return ok;
  if (decision.owner && decision.owner === caller.accountId) return ok;
  return deny('not-owner-or-admin');
}

/** The status a newly logged decision gets. AI proposals are always pending. */
export function initialStatus(caller: Caller, owner: string | null): 'pending' | 'active' {
  if (caller.kind === 'ai') return 'pending';
  return owner === caller.accountId ? 'active' : 'pending';
}

/** The value stored in createdBy. */
export function createdByFor(caller: Caller): string {
  return caller.kind === 'ai' ? caller.agent : caller.accountId;
}
