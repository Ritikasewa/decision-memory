import { describe, expect, it } from 'vitest';
import { approve, buildDecision, formatDecisionId, markSuperseded, reject, validateDraft, ValidationError } from '../src/domain/decision';
import { checkPolicy, initialStatus } from '../src/domain/policy';
import { searchDecisions } from '../src/domain/search';
import { normalizeTags, tokenize } from '../src/domain/text';
import type { Caller } from '../src/domain/types';
import { filterVisible } from '../src/domain/visibility';

const NOW = Date.UTC(2026, 2, 4);
const human: Caller = { kind: 'human', channel: 'ui', accountId: 'acc-1' };
const ai: Caller = { kind: 'ai', channel: 'rovo', accountId: 'acc-1', agent: 'agent:rovo' };

const draft = {
  title: 'Use PostgreSQL for payments',
  statement: 'We use PostgreSQL, not MongoDB, for all payment services.',
  rationale: 'We need transactions and the team knows Postgres.',
  projectKey: 'pay',
  tags: 'Payments, Database ,payments',
};

const make = (overrides = {}) =>
  buildDecision({ id: 'D-007', draft: { ...draft, owner: 'acc-1', ...overrides }, status: 'active', createdBy: 'acc-1', createdVia: 'ui', now: NOW });

describe('text', () => {
  it('tokenizes, drops stop words and plurals, keeps tech names', () => {
    expect(tokenize('Set up MongoDB for the new payments services (OAuth2)')).toEqual(['mongodb', 'payment', 'service', 'oauth2']);
  });
  it('normalizes tags', () => {
    expect(normalizeTags('Payments, Database ,payments, data store')).toEqual(['payments', 'database', 'data-store']);
  });
});

describe('decision', () => {
  it('formats ids with three digits', () => {
    expect(formatDecisionId(7)).toBe('D-007');
    expect(formatDecisionId(1234)).toBe('D-1234');
  });

  it('builds a clean decision from a draft', () => {
    const d = make();
    expect(d.projectKey).toBe('PAY');
    expect(d.tags).toEqual(['payments', 'database']);
    expect(d.decidedAt).toBe('2026-03-04');
    expect(d.source.type).toBe('manual');
    expect(d.searchText).toContain('mongodb');
    expect(d.history).toHaveLength(1);
  });

  it('rejects bad input with a readable message', () => {
    expect(() => validateDraft({ ...draft, title: ' ' }, '2026-03-04')).toThrow('A title is required.');
    expect(() => validateDraft({ ...draft, projectKey: 'not a key!' }, '2026-03-04')).toThrow(ValidationError);
    expect(() => validateDraft({ ...draft, source: { url: 'javascript:alert(1)' } }, '2026-03-04')).toThrow('https://');
    expect(() => validateDraft({ ...draft, supersedes: 'X' }, '2026-03-04')).toThrow('D-007');
  });

  it('follows the state machine', () => {
    const pending = { ...make(), status: 'pending' as const, approvedBy: null };
    const active = approve(pending, 'acc-2', NOW + 1);
    expect(active.status).toBe('active');
    expect(active.approvedBy).toBe('acc-2');
    expect(() => approve(active, 'acc-2', NOW)).toThrow("it is active");
    expect(reject(pending, 'acc-2', NOW).status).toBe('rejected');
    const old = markSuperseded(active, 'D-012', 'acc-2', NOW + 2);
    expect(old.status).toBe('superseded');
    expect(old.supersededBy).toBe('D-012');
  });

  it('caps history at 50 entries', () => {
    let d = make();
    for (let i = 0; i < 60; i++) d = { ...approve({ ...d, status: 'pending' }, 'x', NOW + i) };
    expect(d.history).toHaveLength(50);
  });
});

describe('policy', () => {
  const d = make();
  it('lets anyone signed in read and propose', () => {
    expect(checkPolicy('read', human, null, false).allowed).toBe(true);
    expect(checkPolicy('propose', ai, null, false).allowed).toBe(true);
  });
  it('never lets AI change state', () => {
    for (const op of ['approve', 'reject', 'supersede'] as const) {
      expect(checkPolicy(op, ai, d, true)).toEqual({ allowed: false, reason: 'write-denied-for-ai' });
    }
  });
  it('lets only the owner or an admin decide', () => {
    expect(checkPolicy('approve', human, d, false).allowed).toBe(true);
    const other: Caller = { kind: 'human', channel: 'ui', accountId: 'acc-2' };
    expect(checkPolicy('approve', other, d, false).reason).toBe('not-owner-or-admin');
    expect(checkPolicy('approve', other, d, true).allowed).toBe(true);
  });
  it('denies AI without a user', () => {
    expect(checkPolicy('read', { ...ai, accountId: null }, null, false).reason).toBe('no-principal');
  });
  it('makes AI proposals pending and own decisions active', () => {
    expect(initialStatus(ai, 'acc-1')).toBe('pending');
    expect(initialStatus(human, 'acc-1')).toBe('active');
    expect(initialStatus(human, 'acc-2')).toBe('pending');
  });
});

describe('visibility', () => {
  const page = make({ source: { type: 'confluence-page', id: '123' } });
  const restricted = { ...make(), id: 'D-008', restricted: true };
  const otherProject = { ...make(), id: 'D-009', projectKey: 'HR' };
  const facts = { projects: { PAY: 'yes' as const, HR: 'no' as const }, sources: { 'confluence-page:123': 'yes' as const } };

  it('applies project scope for everyone and hides restricted from AI', () => {
    expect(filterVisible([page, restricted, otherProject], human, facts).map((v) => v.decision.id)).toEqual(['D-007', 'D-008']);
    expect(filterVisible([page, restricted, otherProject], ai, facts).map((v) => v.decision.id)).toEqual(['D-007']);
  });
  it('fails closed for AI when the source check is unknown, flags it for the owner', () => {
    const unknown = { projects: { PAY: 'yes' as const }, sources: {} };
    expect(filterVisible([page], ai, unknown)).toEqual([]);
    expect(filterVisible([page], human, unknown)[0].unverifiedSource).toBe(true);
    const stranger: Caller = { kind: 'human', channel: 'ui', accountId: 'acc-9' };
    expect(filterVisible([page], stranger, unknown)).toEqual([]);
  });
});

describe('search', () => {
  const a = make();
  const b = { ...make({ title: 'Use React for web', statement: 'Frontends use React.', tags: 'frontend' }), id: 'D-008' };
  it('ranks by keyword and filters by status/tag/id', () => {
    expect(searchDecisions([a, b], { query: 'mongodb payments' }).map((d) => d.id)).toEqual(['D-007']);
    expect(searchDecisions([a, b], { tag: 'frontend' }).map((d) => d.id)).toEqual(['D-008']);
    expect(searchDecisions([a, b], { query: 'd-008' }).map((d) => d.id)).toEqual(['D-008']);
    expect(searchDecisions([a, b], { status: 'pending' })).toEqual([]);
  });
});
