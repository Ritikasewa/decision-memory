/**
 * Decision storage on the Custom Entity Store (Jira side). Implements the DecisionRepo port.
 *
 * Each row keeps the filterable fields as typed attributes (they back the indexes) and the full
 * Decision JSON in `doc`. Integers are 32-bit, so `updatedAt` is stored in seconds.
 *
 * IDs (D-001, D-002, …) come from a `counter` entity, updated in the same transaction as the new
 * decision with a condition "counter still equals what I read". If another write got there first,
 * the whole transaction rolls back and we retry with the next number.
 */
import { Filter, FilterConditions, kvs, Sort } from '@forge/kvs';
import { formatDecisionId } from '../domain/decision';
import type { Decision, DecisionStatus } from '../domain/types';
import type { DecisionRepo } from '../access/accessLayer';

const DECISIONS = 'decision';
const COUNTER = 'counter';
const COUNTER_KEY = 'decision';
const MAX_DECISIONS = 2000; // safety cap for in-memory search (documented limitation)
const STATUSES: DecisionStatus[] = ['active', 'pending', 'superseded', 'rejected', 'withdrawn'];

interface DecisionRow {
  status: string;
  projectKey: string;
  owner: string; // "-" when there is no owner (empty strings are not allowed)
  updatedAt: number; // seconds
  doc: Decision;
}

interface CounterRow {
  value: number;
}

const toRow = (d: Decision): DecisionRow => ({
  status: d.status,
  projectKey: d.projectKey,
  owner: d.owner ?? '-',
  updatedAt: Math.floor(d.updatedAt / 1000),
  doc: d,
});

export const kvsDecisionRepo: DecisionRepo = {
  async get(id) {
    const row = await kvs.entity<DecisionRow>(DECISIONS).get(id);
    return row?.doc;
  },

  async listAll() {
    const all: Decision[] = [];
    for (const status of STATUSES) {
      let cursor: string | undefined;
      do {
        let query = kvs
          .entity<DecisionRow>(DECISIONS)
          .query()
          .index('by-status', { partition: [status] })
          .sort(Sort.DESC)
          .limit(100);
        if (cursor) query = query.cursor(cursor);
        const page = await query.getMany();
        all.push(...page.results.map((r) => r.value.doc));
        cursor = page.nextCursor;
      } while (cursor && all.length < MAX_DECISIONS);
    }
    return all.sort((a, b) => b.updatedAt - a.updatedAt);
  },

  async create(build) {
    return withNextId(async (id, counterOp) => {
      const decision = build(id);
      await counterOp(kvs.transact()).set(id, toRow(decision), { entityName: DECISIONS }).execute();
      return decision;
    });
  },

  async update(decision) {
    await kvs.entity<DecisionRow>(DECISIONS).set(decision.id, toRow(decision));
  },

  async supersede(old, build) {
    return withNextId(async (id, counterOp) => {
      const replacement = build(id);
      const oldUpdated = old(id);
      await counterOp(kvs.transact())
        .set(id, toRow(replacement), { entityName: DECISIONS })
        .set(oldUpdated.id, toRow(oldUpdated), { entityName: DECISIONS })
        .execute();
      return replacement;
    });
  },
};

type TransactionBuilder = ReturnType<typeof kvs.transact>;

/**
 * Reads the counter, hands the caller the next ID plus a function that adds the conditional
 * counter update to a transaction, and retries if another write won the race.
 */
async function withNextId<T>(
  run: (id: string, counterOp: (tx: TransactionBuilder) => TransactionBuilder) => Promise<T>,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 5; attempt++) {
    const current = await kvs.entity<CounterRow>(COUNTER).get(COUNTER_KEY);
    if (!current) {
      // First decision on this site: create the counter (harmless if two requests both do it).
      await kvs.entity<CounterRow>(COUNTER).set(COUNTER_KEY, { value: 0 });
      continue;
    }
    const n = current.value;
    const counterOp = (tx: TransactionBuilder) =>
      tx.set<CounterRow>(COUNTER_KEY, { value: n + 1 }, {
        entityName: COUNTER,
        conditions: new Filter<CounterRow>().and('value', FilterConditions.equalTo(n)),
      });
    try {
      return await run(formatDecisionId(n + 1), counterOp);
    } catch (err) {
      lastError = err; // most likely the condition failed: someone else took n+1
    }
  }
  throw new Error(`Could not allocate a decision ID: ${String(lastError)}`);
}
