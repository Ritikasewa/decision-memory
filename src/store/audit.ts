/**
 * Audit log storage (Custom Entity `audit`). Every AI call is appended here; the admin page
 * (step 7) lists it newest first.
 */
import { kvs, Sort } from '@forge/kvs';
import type { AuditEntry } from '../domain/types';
import type { AuditPort } from '../access/accessLayer';

interface AuditRow {
  at: number; // seconds
  channel: string;
  allowed: boolean;
  doc: AuditEntry;
}

export const kvsAudit: Required<AuditPort> = {
  async append(entry) {
    const key = entry.id ?? `${entry.at}-${Math.random().toString(36).slice(2, 10)}`;
    await kvs.entity<AuditRow>('audit').set(key, {
      at: Math.floor(entry.at / 1000),
      channel: entry.channel,
      allowed: entry.allowed,
      doc: entry,
    });
  },

  async list(limit: number) {
    const entries: AuditEntry[] = [];
    let cursor: string | undefined;
    do {
      let query = kvs.entity<AuditRow>('audit').query().index('by-time').sort(Sort.DESC).limit(Math.min(100, limit - entries.length));
      if (cursor) query = query.cursor(cursor);
      const page = await query.getMany();
      entries.push(...page.results.map((r) => r.value.doc));
      cursor = page.nextCursor;
    } while (cursor && entries.length < limit);
    return entries;
  },
};
