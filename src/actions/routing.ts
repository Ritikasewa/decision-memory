/**
 * Which storage an action call may use (pure, so it can be tested without Forge).
 *
 * Forge storage belongs to an installation, and one installation can span Jira + Confluence.
 * Rovo actions opened in Confluence, and every MCP call, arrive with a Confluence `installContext`;
 * if their installation also includes Jira they share the Jira-side storage and must use the real
 * ledger and audit log (verified 2026-12-14: the Confluence-context MCP call read the Jira counter).
 * Only a Confluence-only installation falls back to the bridge (AI snapshot + inbox).
 */
export function productOf(context: Record<string, any>): 'jira' | 'confluence' {
  return String(context?.installContext ?? '').includes(':confluence::') ? 'confluence' : 'jira';
}

export function sharesJiraStorage(context: Record<string, any>): boolean {
  if (productOf(context) === 'jira') return true;
  const contexts = context?.installation?.contexts;
  return Array.isArray(contexts) && contexts.some((c) => c?.resourceOwner === 'jira');
}
