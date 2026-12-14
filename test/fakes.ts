/** In-memory stand-ins for storage, permission checks and audit, used by the access-layer tests. */
import { formatDecisionId } from '../src/domain/decision';
import type { AuditEntry, Caller, Decision } from '../src/domain/types';
import type { Access, VisibilityFacts } from '../src/domain/visibility';
import { sourceKey } from '../src/domain/visibility';
import type { AuditPort, DecisionRepo, PermissionPort, Ports } from '../src/access/accessLayer';

export class MemoryRepo implements DecisionRepo {
  items = new Map<string, Decision>();
  private counter = 0;

  async get(id: string) {
    return this.items.get(id);
  }
  async listAll() {
    return [...this.items.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  }
  async create(build: (id: string) => Decision) {
    const d = build(formatDecisionId(++this.counter));
    this.items.set(d.id, d);
    return d;
  }
  async update(d: Decision) {
    this.items.set(d.id, d);
  }
  async supersede(old: (replacementId: string) => Decision, build: (id: string) => Decision) {
    const id = formatDecisionId(++this.counter);
    const replacement = build(id);
    const oldUpdated = old(id);
    this.items.set(oldUpdated.id, oldUpdated);
    this.items.set(id, replacement);
    return replacement;
  }
}

/** Configurable permission answers: which projects/sources each account can see, who is admin. */
export class FakePermissions implements PermissionPort {
  admins = new Set<string>();
  projects: Record<string, Record<string, Access>> = {}; // accountId → projectKey → access
  sources: Record<string, Access> = {}; // sourceKey → access (same for everyone)

  async isJiraAdmin(caller: Caller) {
    return caller.accountId !== null && this.admins.has(caller.accountId);
  }
  async projectKeys(caller: Caller) {
    const mine = caller.accountId ? (this.projects[caller.accountId] ?? {}) : {};
    return Object.keys(mine).filter((k) => mine[k] === 'yes');
  }
  async visibility(caller: Caller, decisions: Decision[]): Promise<VisibilityFacts> {
    const facts: VisibilityFacts = { projects: {}, sources: {} };
    const mine = caller.accountId ? (this.projects[caller.accountId] ?? {}) : {};
    for (const d of decisions) {
      facts.projects[d.projectKey] = mine[d.projectKey] ?? 'no';
      const key = sourceKey(d);
      if (key) facts.sources[key] = this.sources[key] ?? 'unknown';
    }
    return facts;
  }
}

export class MemoryAudit implements AuditPort {
  entries: AuditEntry[] = [];
  async append(entry: AuditEntry) {
    const i = entry.id ? this.entries.findIndex((e) => e.id === entry.id) : -1;
    if (i >= 0) this.entries[i] = entry;
    else this.entries.push(entry);
  }
  async list(limit: number) {
    return [...this.entries].reverse().slice(0, limit);
  }
}

export function makePorts() {
  const repo = new MemoryRepo();
  const permissions = new FakePermissions();
  const audit = new MemoryAudit();
  let clock = Date.UTC(2026, 2, 4); // March 4, 2026
  const ports: Ports = { repo, permissions, audit, now: () => (clock += 1000) };
  return { ports, repo, permissions, audit };
}

export const ravi: Caller = { kind: 'human', channel: 'ui', accountId: 'acc-ravi' };
export const priya: Caller = { kind: 'human', channel: 'ui', accountId: 'acc-priya' };
export const admin: Caller = { kind: 'human', channel: 'ui', accountId: 'acc-admin' };
export const rovoForRavi: Caller = { kind: 'ai', channel: 'rovo', accountId: 'acc-ravi', agent: 'agent:rovo' };
export const mcpNoUser: Caller = { kind: 'ai', channel: 'mcp', accountId: null, agent: 'agent:mcp' };
