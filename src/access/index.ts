/**
 * Production wiring: the access layer with Forge storage, Forge permission checks and the audit log.
 * Call these once per request (never cache them in a module variable: that could leak between sites).
 */
import { kvsAudit } from '../store/audit';
import { inboxAudit, publishingRepo, snapshotRepo } from '../store/bridge';
import { kvsDecisionRepo } from '../store/decisions';
import { createAccessLayer } from './accessLayer';
import { createForgePermissions } from './permissions';

/** Jira side (ledger, issue panel, Jira-invoked actions): the real ledger. Writes republish the AI snapshot. */
export function accessLayerForRequest() {
  return createAccessLayer({
    repo: publishingRepo(kvsDecisionRepo),
    permissions: createForgePermissions(),
    audit: kvsAudit,
    now: () => Date.now(),
  });
}

/**
 * For Rovo / MCP actions. Invoked from Confluence, our code runs in the Confluence installation and
 * can't read the Jira-side storage, so it reads the AI snapshot and queues proposals + audit entries.
 */
export function accessLayerForProduct(product: 'jira' | 'confluence') {
  if (product === 'jira') return accessLayerForRequest();
  return createAccessLayer({
    repo: snapshotRepo(),
    permissions: createForgePermissions(),
    audit: inboxAudit,
    now: () => Date.now(),
  });
}
