import { beforeEach, describe, expect, it } from 'vitest';
import * as actions from '../src/actions/handlers';
import type { ActionEnv } from '../src/actions/handlers';
import { createAccessLayer } from '../src/access/accessLayer';
import { buildDecision } from '../src/domain/decision';
import { CONFLUENCE_NOT_CONNECTED, ConfluenceNotConnectedError } from '../src/domain/confluenceImport';
import { parseInboxEntry, replayProposal, shard, snapshotDecisions, unshard } from '../src/domain/bridge';
import type { Caller, Decision } from '../src/domain/types';
import { makePorts, mcpNoUser, priya, rovoForRavi } from './fakes';

let env: ReturnType<typeof makePorts>;
let layer: ReturnType<typeof createAccessLayer>;

const actionEnv = (caller: Caller, location: ActionEnv['location'] = {}): ActionEnv => ({
  layer,
  caller,
  location,
  readIssue: async (key) => ({
    id: '10042',
    key,
    projectKey: 'PAY',
    summary: 'Set up MongoDB for the new payments service',
    description: '',
    labels: [],
    components: [],
  }),
  readPage: async (id) => ({ id, title: 'Architecture meeting – March 4', url: null, text: 'We agreed: PostgreSQL.', items: [] }),
  ownerNames: async (ids) => Object.fromEntries(ids.map((id) => [id, id === 'acc-priya' ? 'Priya' : 'Someone'])),
});

beforeEach(async () => {
  env = makePorts();
  layer = createAccessLayer(env.ports);
  env.permissions.projects['acc-priya'] = { PAY: 'yes' };
  env.permissions.projects['acc-ravi'] = { PAY: 'yes' };
  await layer.propose(priya, {
    title: 'Use PostgreSQL for payment services',
    statement: 'We use PostgreSQL, not MongoDB, for all payment services.',
    projectKey: 'PAY',
    tags: 'payments, database',
  });
  await layer.propose(priya, {
    title: 'Salary bands for payments team',
    statement: 'Payment engineers move to band 5.',
    projectKey: 'PAY',
    restricted: true,
  });
});

describe('Rovo actions', () => {
  it('search returns agreed decisions with owner names, never restricted ones, and is audited', async () => {
    const res = await actions.searchDecisions(actionEnv(rovoForRavi), { query: 'payment' });
    expect(res.decisions.map((d) => d.id)).toEqual(['D-001']);
    expect(res.decisions[0]).toMatchObject({ owner: 'Priya', status: 'active' });
    expect(JSON.stringify(res)).not.toContain('acc-priya'); // no accountIds to the model
    expect(env.audit.entries.at(-1)).toMatchObject({ tool: 'search-decisions', accountId: 'acc-ravi', resultCount: 1, allowed: true });
  });

  it('refuses callers without a user, and audits the refusal', async () => {
    await expect(actions.searchDecisions(actionEnv(mcpNoUser), { query: 'x' })).rejects.toMatchObject({ reason: 'no-principal' });
    expect(env.audit.entries.at(-1)).toMatchObject({ allowed: false, reason: 'no-principal' });
  });

  it('check-conflicts uses the viewed issue by default and returns candidates with reasons', async () => {
    const res = await actions.checkConflicts(actionEnv(rovoForRavi, { issueKey: 'PAY-42', issueId: '10042' }), {});
    expect(res.checked.issueKey).toBe('PAY-42');
    expect(res.candidates.map((c) => c.id)).toEqual(['D-001']);
    expect(res.candidates[0].whyFlagged).toContain('mongodb');
  });

  it('check-conflicts also works on plain text, and needs one of the two', async () => {
    const res = await actions.checkConflicts(actionEnv(rovoForRavi), { text: 'Move payment services to MongoDB' });
    expect(res.candidates.map((c) => c.id)).toEqual(['D-001']);
    await expect(actions.checkConflicts(actionEnv(rovoForRavi), {})).rejects.toThrow('issue key');
  });

  it('propose saves pending proposals owned by the requesting user, sourced from the viewed page', async () => {
    const res = await actions.proposeDecisions(actionEnv(rovoForRavi, { pageId: '262362', pageUrl: 'https://x.atlassian.net/wiki/p/262362' }), {
      decisionsJson: JSON.stringify([
        { title: 'Weekly on-call rotation', statement: 'On-call rotates every Monday.', tags: ['operations'], excerpt: 'We agreed on-call rotates Mondays.', projectKey: 'PAY' },
        { title: 'No project', statement: 'Something.' },
      ]),
    });
    expect(res.saved).toMatchObject([{ id: 'D-003', title: 'Weekly on-call rotation', status: 'pending' }]);
    expect(res.failed[0].error).toContain('Jira project');
    const saved = await env.repo.get('D-003');
    expect(saved).toMatchObject({
      status: 'pending',
      owner: 'acc-ravi',
      createdBy: 'agent:rovo',
      onBehalfOf: 'acc-ravi',
      source: { type: 'confluence-page', id: '262362', excerpt: 'We agreed on-call rotates Mondays.' },
    });
  });

  it('propose skips decisions already in the ledger and reports possible contradictions (8a, C)', async () => {
    const res = await actions.proposeDecisions(actionEnv(rovoForRavi), {
      projectKey: 'PAY',
      decisionsJson: JSON.stringify([
        { title: 'Use PostgreSQL for payment services', statement: 'We use PostgreSQL, not MongoDB, for all payment services.' },
        { title: 'Set up MongoDB for the new payments service', statement: 'We will run MongoDB for the new payments service.' },
      ]),
    });
    expect(res.skipped).toEqual([{ title: 'Use PostgreSQL for payment services', alreadyRecordedAs: 'D-001' }]);
    expect(res.saved).toHaveLength(1);
    expect(res.saved[0].related[0]).toMatchObject({ id: 'D-001', relation: 'possible-contradiction' });
  });

  it('propose only accepts projects the user can access, and says which ones they have (8b)', async () => {
    const res = await actions.proposeDecisions(actionEnv(rovoForRavi), {
      decisionsJson: JSON.stringify([{ title: 'Weekly demo', statement: 'Demo every Friday.', projectKey: 'NOPE' }]),
    });
    expect(res.saved).toEqual([]);
    expect(res.failed[0].error).toContain("Project NOPE doesn't exist");
    expect(res.failed[0].error).toContain('PAY');
  });

  it('get-page-content lists the user\'s projects and what was already recorded from the page (8a, 8b)', async () => {
    await layer.importFromPage(priya, { id: '262362', title: 'Arch', url: null, createdAt: '2026-03-04' }, [{ localId: 'x', state: 'DECIDED', text: 'Weekly on-call rotation.' }], { projectKey: 'PAY' });
    env.permissions.sources['confluence-page:262362'] = 'yes'; // Ravi can see the page (else AI fails closed)
    const res = await actions.getPageContent(actionEnv(rovoForRavi, { pageId: '262362' }), {});
    expect(res.yourJiraProjects).toEqual(['PAY']);
    expect(res.alreadyRecordedFromThisPage.map((d) => d.title)).toEqual(['Weekly on-call rotation']);
  });

  it('check-conflicts reports active decisions that contradict each other', async () => {
    await layer.propose(priya, { title: 'Set up MongoDB for the new payments service', statement: 'MongoDB for the new payments service.', projectKey: 'PAY' });
    const res = await actions.checkConflicts(actionEnv(rovoForRavi), { text: 'use postgres for payments' });
    expect(res.ledgerInconsistencies).toHaveLength(1);
    expect(res.ledgerInconsistencies[0].why).toBe('D-001 rules out mongodb, but D-003 uses it');
    expect(res.ledgerInconsistencies[0].decisions.map((d) => d.owner)).toEqual(['Priya', 'Priya']);
  });

  it('propose rejects bad JSON and too many items', async () => {
    await expect(actions.proposeDecisions(actionEnv(rovoForRavi), { decisionsJson: 'not json' })).rejects.toThrow('JSON array');
    const many = JSON.stringify(Array.from({ length: 11 }, () => ({ title: 't', statement: 's', projectKey: 'PAY' })));
    await expect(actions.proposeDecisions(actionEnv(rovoForRavi), { decisionsJson: many })).rejects.toThrow('at most 10');
  });

  it('get-decision refuses restricted decisions for AI and validates the ID', async () => {
    await expect(actions.getDecision(actionEnv(rovoForRavi), { id: 'D-002' })).rejects.toThrow();
    await expect(actions.getDecision(actionEnv(rovoForRavi), { id: 'hello' })).rejects.toThrow('D-007');
    expect((await actions.getDecision(actionEnv(rovoForRavi), { id: 'd-001' })).decision.id).toBe('D-001');
  });

  it('get-page-content falls back to the viewed page', async () => {
    const res = await actions.getPageContent(actionEnv(rovoForRavi, { pageId: '262362' }), {});
    expect(res).toMatchObject({ pageId: '262362', title: 'Architecture meeting – March 4' });
  });

  it('get-page-content passes on "Confluence not connected" unchanged (not "page doesn\'t exist")', async () => {
    const notConnected: ActionEnv = {
      ...actionEnv(rovoForRavi, { pageId: '262362' }),
      readPage: async () => {
        throw new ConfluenceNotConnectedError();
      },
    };
    await expect(actions.getPageContent(notConnected, {})).rejects.toThrow(CONFLUENCE_NOT_CONNECTED);
  });
});

describe('cross-product bridge', () => {
  const d = (id: string, extra: Partial<Decision> = {}): Decision => ({
    ...buildDecision({ id, draft: { title: `t ${id}`, statement: 'x'.repeat(1500), projectKey: 'PAY' }, status: 'active', createdBy: 'acc-priya', createdVia: 'ui', now: 0 }),
    ...extra,
  });

  it('the snapshot holds only what AI may see, without history', () => {
    const snap = snapshotDecisions([d('D-001'), d('D-002', { restricted: true }), d('D-003', { status: 'pending' }), d('D-004', { status: 'superseded' })]);
    expect(snap.map((x) => x.id)).toEqual(['D-001', 'D-004']);
    expect(snap.every((x) => x.history.length === 0)).toBe(true);
  });

  it('shards stay under the size limit and round-trip', () => {
    const many = Array.from({ length: 60 }, (_, i) => d(`D-${String(i + 1).padStart(3, '0')}`));
    const shards = shard(many, 30_000);
    expect(shards.length).toBeGreaterThan(1);
    expect(shards.every((s) => s.length <= 30_000)).toBe(true);
    expect(unshard(shards).map((x) => x.id)).toEqual(many.map((x) => x.id));
    expect(shard([])).toEqual(['[]']);
  });

  it('a queued proposal replays only as an AI caller for the same user', () => {
    const queued = { ...d('D-000', { status: 'pending', createdVia: 'rovo', createdBy: 'agent:rovo', onBehalfOf: 'acc-ravi' }) };
    const replay = replayProposal(queued)!;
    expect(replay.caller).toEqual({ kind: 'ai', channel: 'rovo', accountId: 'acc-ravi', agent: 'agent:rovo' });
    expect(replayProposal({ ...queued, createdVia: 'ui' })).toBeNull(); // can't smuggle in a human (active) decision
    expect(replayProposal({ ...queued, onBehalfOf: undefined })).toBeNull();
  });

  it('ingesting a replayed proposal creates a pending decision, re-checking permissions', async () => {
    const queued = d('D-000', { status: 'pending', createdVia: 'rovo', onBehalfOf: 'acc-ravi', owner: 'acc-ravi', title: 'From Confluence' });
    const replay = replayProposal(queued)!;
    const created = await layer.propose(replay.caller, replay.draft, replay.via);
    expect(created).toMatchObject({ id: 'D-003', status: 'pending', createdVia: 'rovo', onBehalfOf: 'acc-ravi' });
    env.permissions.projects['acc-ravi'] = {}; // Ravi lost access to PAY meanwhile
    await expect(layer.propose(replay.caller, replay.draft, replay.via)).rejects.toThrow();
  });

  it('inbox parsing drops anything malformed', () => {
    expect(parseInboxEntry(null)).toBeNull();
    expect(parseInboxEntry({ type: 'delete-everything' })).toBeNull();
    expect(parseInboxEntry({ type: 'audit', entry: { channel: 'web', tool: 'x' } })).toBeNull();
    expect(parseInboxEntry({ type: 'audit', at: 1, entry: { channel: 'rovo', tool: 'search-decisions' } })?.type).toBe('audit');
  });
});

describe('MCP / Rovo routing (which storage a call uses)', async () => {
  const { productOf, sharesJiraStorage } = await import('../src/actions/routing');
  const conf = 'ari:cloud:confluence::site/bc975b68';
  it('Jira-context calls use the ledger', () => {
    expect(sharesJiraStorage({ installContext: 'ari:cloud:jira::site/bc975b68' })).toBe(true);
  });
  it('Confluence-context calls (all MCP calls) use the ledger when the installation includes Jira', () => {
    const ctx = { installContext: conf, installation: { contexts: [{ resourceOwner: 'jira' }, { resourceOwner: 'confluence' }] } };
    expect(productOf(ctx)).toBe('confluence');
    expect(sharesJiraStorage(ctx)).toBe(true);
  });
  it('a Confluence-only installation falls back to the bridge', () => {
    expect(sharesJiraStorage({ installContext: conf, installation: { contexts: [{ resourceOwner: 'confluence' }] } })).toBe(false);
    expect(sharesJiraStorage({ installContext: conf })).toBe(false);
  });
});

describe('app property values', async () => {
  const { parsePropertyValue } = await import('../src/store/appProperties');
  it('parses values Jira returns as JSON text', () => {
    expect(parsePropertyValue<{ shards: number }>('{"shards":1,"count":3}')).toEqual({ shards: 1, count: 3 });
    expect(parseInboxEntry(parsePropertyValue(JSON.stringify({ type: 'audit', at: 1, entry: { channel: 'mcp', tool: 'search-decisions' } })))?.type).toBe('audit');
  });
  it('keeps objects and non-JSON text as they are', () => {
    expect(parsePropertyValue({ a: 1 })).toEqual({ a: 1 });
    expect(parsePropertyValue('plain')).toBe('plain');
    expect(parsePropertyValue(undefined)).toBeNull();
  });
});
