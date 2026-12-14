/**
 * The cross-product bridge on Forge (ARCHITECTURE §0.1a). See `src/domain/bridge.ts` for the idea.
 *
 * Jira side:  `publishingRepo` republishes the AI snapshot after every ledger write;
 *             `ingestInbox` turns queued Confluence-side proposals into pending decisions.
 * Confluence side: `snapshotRepo` reads the snapshot and queues proposals; `inboxAudit` queues
 *             audit entries.
 */
import type { AuditPort, DecisionRepo } from '../access/accessLayer';
import { createAccessLayer } from '../access/accessLayer';
import { createForgePermissions } from '../access/permissions';
import {
  INBOX_PREFIX,
  inboxKey,
  MAX_SHARDS,
  parseInboxEntry,
  replayProposal,
  shard,
  SNAPSHOT_META_KEY,
  SNAPSHOT_SHARD_PREFIX,
  snapshotDecisions,
  unshard,
  type InboxEntry,
  type SnapshotMeta,
} from '../domain/bridge';
import type { Decision } from '../domain/types';
import { deleteProperty, getProperty, listPropertyKeys, putProperty } from './appProperties';
import { kvsAudit } from './audit';

const random = () => Math.random().toString(36).slice(2);

// ---------- Jira side ----------

/** Writes the AI snapshot (active + superseded, no restricted) as app property shards. */
export async function publishSnapshot(all: Decision[]): Promise<SnapshotMeta> {
  const visibleToAi = snapshotDecisions(all);
  const shards = shard(visibleToAi).slice(0, MAX_SHARDS);
  if (shards.length === MAX_SHARDS) console.warn('AI snapshot is full: older decisions were left out');
  const previous = await getProperty<SnapshotMeta>(SNAPSHOT_META_KEY).catch(() => null);
  for (let i = 0; i < shards.length; i++) await putProperty(`${SNAPSHOT_SHARD_PREFIX}${i}`, shards[i]);
  const meta: SnapshotMeta = { shards: shards.length, count: unshard(shards).length, publishedAt: Date.now() };
  await putProperty(SNAPSHOT_META_KEY, meta);
  for (let i = shards.length; i < (previous?.shards ?? 0); i++) await deleteProperty(`${SNAPSHOT_SHARD_PREFIX}${i}`);
  return meta;
}

/** The Jira-side repo, republishing the snapshot after each write so Confluence-side reads stay fresh. */
export function publishingRepo(inner: DecisionRepo): DecisionRepo {
  const republish = async () => {
    try {
      await publishSnapshot(await inner.listAll());
    } catch (err) {
      console.error('AI snapshot publish failed', String(err)); // the ledger write itself succeeded
    }
  };
  return {
    get: (id) => inner.get(id),
    listAll: () => inner.listAll(),
    async create(build) {
      const d = await inner.create(build);
      await republish();
      return d;
    },
    async update(decision) {
      await inner.update(decision);
      await republish();
    },
    async supersede(old, build) {
      const d = await inner.supersede(old, build);
      await republish();
      return d;
    },
  };
}

/**
 * Ingests the inbox: proposals become *pending* decisions (re-validated through the access layer,
 * with the permission checks of the user they were made for), audit entries go to the audit log.
 * Each entry is deleted once handled; a bad entry is logged and deleted so it can't block the queue.
 */
export async function ingestInbox(repo: DecisionRepo): Promise<{ proposals: number; audits: number }> {
  const keys = (await listPropertyKeys(INBOX_PREFIX)).sort().slice(0, 50);
  let proposals = 0;
  let audits = 0;
  const layer = createAccessLayer({ repo, permissions: createForgePermissions(), audit: kvsAudit, now: () => Date.now() });
  for (const key of keys) {
    try {
      const entry = parseInboxEntry(await getProperty<unknown>(key));
      if (!entry) console.warn(`inbox entry ${key} dropped: unrecognised shape`);
      if (entry?.type === 'audit') {
        await kvsAudit.append(entry.entry);
        audits++;
      } else if (entry?.type === 'propose') {
        const replay = replayProposal(entry.decision);
        if (replay) {
          await layer.propose(replay.caller, replay.draft, replay.via);
          proposals++;
        }
      }
    } catch (err) {
      console.warn(`inbox entry ${key} dropped:`, String(err));
    }
    await deleteProperty(key).catch((e) => console.error(`inbox delete ${key} failed`, String(e)));
  }
  if (keys.length) console.log(`inbox: ${proposals} proposals, ${audits} audit entries ingested`);
  return { proposals, audits };
}

/** On ledger load: ingest the inbox, and publish the snapshot if it has never been published. */
export async function syncBridge(repo: DecisionRepo): Promise<void> {
  try {
    await ingestInbox(repo);
    if (!(await getProperty<SnapshotMeta>(SNAPSHOT_META_KEY))) await publishSnapshot(await repo.listAll());
  } catch (err) {
    console.error('bridge sync failed', String(err)); // never block the ledger page on this
  }
}

// ---------- Confluence side ----------

async function enqueue(entry: InboxEntry) {
  await putProperty(inboxKey(random()), entry);
}

/**
 * Read-only view of the ledger for Confluence-side code. Reads come from the AI snapshot; a new
 * proposal is queued for the Jira side and returned with the provisional ID "queued".
 * Approve / reject / supersede are never possible from here (AI can't do them anyway).
 */
export function snapshotRepo(): DecisionRepo {
  let cache: Promise<Decision[]> | null = null;
  const load = () => {
    cache ??= (async () => {
      const meta = await getProperty<SnapshotMeta>(SNAPSHOT_META_KEY);
      if (!meta) return [];
      const shards = await Promise.all(
        Array.from({ length: Math.min(Number(meta.shards) || 0, MAX_SHARDS) }, (_, i) => getProperty<unknown>(`${SNAPSHOT_SHARD_PREFIX}${i}`)),
      );
      // A shard may come back as the JSON text we stored or already parsed into an array.
      return unshard(shards.map((s) => (Array.isArray(s) ? JSON.stringify(s) : s)).filter((s): s is string => typeof s === 'string'));
    })();
    return cache;
  };
  const readOnly = () => {
    throw new Error('The ledger can only be changed from Jira.');
  };
  return {
    async get(id) {
      return (await load()).find((d) => d.id === id);
    },
    listAll: load,
    async create(build) {
      const decision = build('D-000'); // validated + built exactly like on the Jira side
      await enqueue({ type: 'propose', at: Date.now(), decision });
      return { ...decision, id: 'queued' };
    },
    update: readOnly,
    supersede: readOnly,
  };
}

export const inboxAudit: AuditPort = {
  async append(entry) {
    await enqueue({ type: 'audit', at: Date.now(), entry });
  },
};
