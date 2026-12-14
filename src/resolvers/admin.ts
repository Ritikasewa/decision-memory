/**
 * Jira admin page: the AI audit log (every Rovo / MCP call, allowed or denied) and how to connect
 * an MCP client. The page itself is only in Jira admin settings, but the resolver checks again:
 * any resolver can be called directly, so only Jira admins get the log.
 */
import type Resolver from '@forge/resolver';
import { accessLayerForRequest } from '../access';
import { displayNames } from '../integrations/jira';
import { syncBridge } from '../store/bridge';
import { kvsDecisionRepo } from '../store/decisions';
import { handle } from './common';

/** The app's UUID, from the module's localId: ari:cloud:ecosystem::extension/<appId>/<envId>/static/<key>. */
export function appIdFrom(localId: unknown): string | null {
  const m = /ecosystem::extension\/([0-9a-f-]{36})\//.exec(String(localId ?? ''));
  return m ? m[1] : null;
}

export function defineAdmin(resolver: Resolver) {
  resolver.define(
    'auditLog',
    handle(async (p: { limit?: number }, caller, context) => {
      const layer = accessLayerForRequest();
      const limit = Number(p.limit) || 200;
      await layer.auditLog(caller, 1); // admin check before any work
      await syncBridge(kvsDecisionRepo); // pull in entries queued by Confluence-side Rovo calls
      const entries = await layer.auditLog(caller, limit);
      const ids = [...new Set(entries.map((e) => e.accountId).filter((a): a is string => Boolean(a)))];
      const names = await displayNames(ids);
      const appId = appIdFrom(context.localId);
      return {
        entries: entries.map((e) => ({ ...e, userName: e.accountId ? names[e.accountId] ?? null : null })),
        mcpUrl: appId ? `https://mcp.atlassian.com/forge/${appId}` : null,
      };
    }),
  );
}
