/**
 * The cross-product bridge, pure part (ARCHITECTURE §0.1a).
 *
 * Forge storage is separate per product, so when Rovo runs our actions from Confluence they can't
 * read the Jira-side ledger directly. Instead:
 *  - the Jira side publishes an **AI snapshot** (what AI may see: active + superseded, never
 *    restricted) as Jira app properties, split into shards of at most ~30 KB;
 *  - the Confluence side writes **inbox** entries (AI proposals, audit entries) that the Jira side
 *    ingests later. Inbox content is untrusted: proposals are re-validated and can only ever become
 *    *pending* decisions that a person must approve.
 */
import type { AuditEntry, Caller, Decision, DecisionDraft } from './types';

export const SNAPSHOT_META_KEY = 'dm.snapshot.meta';
export const SNAPSHOT_SHARD_PREFIX = 'dm.snapshot.';
export const INBOX_PREFIX = 'dm.inbox.';
export const MAX_SHARD_CHARS = 30_000; // app property values are limited to 32,768 characters
export const MAX_SHARDS = 20;

export interface SnapshotMeta {
  shards: number;
  count: number;
  publishedAt: number;
}

/** What AI callers are ever allowed to see, without history (it isn't needed and costs space). */
export function snapshotDecisions(all: Decision[]): Decision[] {
  return all
    .filter((d) => (d.status === 'active' || d.status === 'superseded') && !d.restricted)
    .map((d) => ({ ...d, history: [] }));
}

/** Splits decisions into JSON arrays of at most `maxChars` characters each. */
export function shard(decisions: Decision[], maxChars = MAX_SHARD_CHARS): string[] {
  const shards: string[] = [];
  let current: string[] = [];
  let size = 2; // "[]"
  for (const d of decisions) {
    const json = JSON.stringify(d);
    if (json.length + 2 > maxChars) continue; // can't happen with LIMITS, but never write an invalid shard
    if (current.length > 0 && size + json.length + 1 > maxChars) {
      shards.push(`[${current.join(',')}]`);
      current = [];
      size = 2;
    }
    current.push(json);
    size += json.length + (current.length > 1 ? 1 : 0);
  }
  if (current.length > 0 || shards.length === 0) shards.push(`[${current.join(',')}]`);
  return shards;
}

export function unshard(shards: string[]): Decision[] {
  return shards.flatMap((s) => {
    try {
      const parsed = JSON.parse(s);
      return Array.isArray(parsed) ? (parsed as Decision[]) : [];
    } catch {
      return [];
    }
  });
}

// ---------- inbox ----------

export type InboxEntry =
  | { type: 'propose'; at: number; decision: Decision } // an AI proposal built on the Confluence side
  | { type: 'audit'; at: number; entry: AuditEntry };

export function inboxKey(random: string): string {
  return `${INBOX_PREFIX}${Date.now()}.${random.replace(/[^a-z0-9]/gi, '').slice(0, 12)}`;
}

/** Checks the shape of an inbox value read back from Jira. Anything odd is dropped. */
export function parseInboxEntry(value: unknown): InboxEntry | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (v.type === 'propose' && v.decision && typeof v.decision === 'object') {
    return { type: 'propose', at: Number(v.at) || 0, decision: v.decision as Decision };
  }
  if (v.type === 'audit' && v.entry && typeof v.entry === 'object') {
    const e = v.entry as AuditEntry;
    if ((e.channel === 'rovo' || e.channel === 'mcp') && typeof e.tool === 'string') {
      return { type: 'audit', at: Number(v.at) || 0, entry: e };
    }
  }
  return null;
}

/**
 * Turns a queued proposal back into "who asked" + "what they asked for". Only an AI caller can come
 * out of this (a proposal can never become active), and only with the accountId it was made for.
 */
export function replayProposal(d: Decision): { caller: Caller; draft: DecisionDraft; via: 'rovo' | 'mcp' } | null {
  const via = d.createdVia === 'mcp' ? 'mcp' : d.createdVia === 'rovo' ? 'rovo' : null;
  if (!via || typeof d.onBehalfOf !== 'string' || !d.onBehalfOf) return null;
  return {
    via,
    caller: { kind: 'ai', channel: via, accountId: d.onBehalfOf, agent: via === 'mcp' ? 'agent:mcp' : 'agent:rovo' },
    draft: {
      title: d.title,
      statement: d.statement,
      rationale: d.rationale,
      owner: d.owner,
      decidedAt: d.decidedAt,
      tags: d.tags,
      projectKey: d.projectKey,
      restricted: d.restricted,
      source: d.source,
    },
  };
}
