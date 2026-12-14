import { beforeEach, describe, expect, it } from 'vitest';
import { AccessDeniedError, createAccessLayer } from '../src/access/accessLayer';
import { admin, makePorts, mcpNoUser, priya, ravi, rovoForRavi } from './fakes';

const draft = {
  title: 'Use PostgreSQL for payments',
  statement: 'We use PostgreSQL, not MongoDB, for all payment services.',
  projectKey: 'PAY',
  tags: 'payments',
};

let env: ReturnType<typeof makePorts>;
let layer: ReturnType<typeof createAccessLayer>;

beforeEach(() => {
  env = makePorts();
  layer = createAccessLayer(env.ports);
  for (const who of ['acc-ravi', 'acc-priya', 'acc-admin']) env.permissions.projects[who] = { PAY: 'yes' };
  env.permissions.admins.add('acc-admin');
});

describe('logging and proposing', () => {
  it('a human logging their own decision makes it active', async () => {
    const d = await layer.propose(priya, draft);
    expect(d).toMatchObject({ id: 'D-001', status: 'active', owner: 'acc-priya', createdVia: 'ui', approvedBy: 'acc-priya' });
  });

  it('logging for someone else is pending until the owner approves', async () => {
    const d = await layer.propose(ravi, { ...draft, owner: 'acc-priya' });
    expect(d.status).toBe('pending');
    await expect(layer.approve(ravi, d.id)).rejects.toThrow(AccessDeniedError);
    const approved = await layer.approve(priya, d.id);
    expect(approved).toMatchObject({ status: 'active', approvedBy: 'acc-priya' });
  });

  it('AI proposals are always pending, record who asked, and cannot be approved by AI', async () => {
    const d = await layer.propose(rovoForRavi, { ...draft, owner: 'acc-ravi' });
    expect(d).toMatchObject({ status: 'pending', createdBy: 'agent:rovo', onBehalfOf: 'acc-ravi', createdVia: 'rovo' });
    await expect(layer.approve(rovoForRavi, d.id)).rejects.toMatchObject({ reason: 'write-denied-for-ai' });
  });

  it('refuses a project the caller cannot see', async () => {
    await expect(layer.propose(ravi, { ...draft, projectKey: 'HR' })).rejects.toMatchObject({ reason: 'project-not-visible' });
  });

  it('refuses AI calls without a user', async () => {
    await expect(layer.propose(mcpNoUser, draft)).rejects.toMatchObject({ reason: 'no-principal' });
  });
});

describe('reading', () => {
  it('hides restricted decisions from AI but not from people with access', async () => {
    await layer.propose(priya, { ...draft, restricted: true });
    expect(await layer.search(ravi, {})).toHaveLength(1);
    expect(await layer.search(rovoForRavi, {})).toHaveLength(0);
  });

  it('does not reveal decisions in projects the caller cannot browse', async () => {
    env.permissions.projects['acc-priya'].HR = 'yes';
    const hr = await layer.propose(priya, { ...draft, projectKey: 'HR' });
    expect(await layer.search(ravi, {})).toHaveLength(0);
    await expect(layer.get(ravi, hr.id)).rejects.toMatchObject({ reason: 'not-found' });
  });

  it('tells the UI who can decide', async () => {
    const d = await layer.propose(priya, draft);
    expect((await layer.get(priya, d.id)).canDecide).toBe(true);
    expect((await layer.get(ravi, d.id)).canDecide).toBe(false);
    expect((await layer.get(admin, d.id)).canDecide).toBe(true);
  });
});

describe('superseding', () => {
  it('links old and new decisions and shows the chain', async () => {
    const old = await layer.propose(priya, draft);
    const next = await layer.supersede(priya, old.id, { ...draft, title: 'Use PostgreSQL 16 for payments' });
    expect(next).toMatchObject({ id: 'D-002', status: 'active', supersedes: 'D-001' });
    expect(env.repo.items.get('D-001')).toMatchObject({ status: 'superseded', supersededBy: 'D-002' });
    const view = await layer.get(ravi, 'D-002');
    expect(view.chain.map((d) => d.id)).toEqual(['D-001', 'D-002']);
  });

  it('only the owner or an admin can supersede, and only active decisions', async () => {
    const old = await layer.propose(priya, draft);
    await expect(layer.supersede(ravi, old.id, draft)).rejects.toMatchObject({ reason: 'not-owner-or-admin' });
    await layer.supersede(admin, old.id, draft);
    await expect(layer.supersede(admin, old.id, draft)).rejects.toThrow('Only active decisions');
  });
});

describe('audit', () => {
  it('records allowed and denied AI calls, never human ones', async () => {
    await layer.audited(rovoForRavi, 'search-decisions', { query: 'db' }, () => layer.search(rovoForRavi, {}), (r) => r.length);
    await expect(
      layer.audited(rovoForRavi, 'approve', { id: 'D-001' }, () => layer.approve(rovoForRavi, 'D-001'), () => 1),
    ).rejects.toThrow();
    await layer.audited(ravi, 'search', {}, () => layer.search(ravi, {}), (r) => r.length);
    expect(env.audit.entries.map((e) => [e.tool, e.allowed, e.reason])).toEqual([
      ['search-decisions', true, 'ok'],
      ['approve', false, 'write-denied-for-ai'],
    ]);
  });
});

describe('editing wording', () => {
  it('lets the owner fix a typo in place, keeps the old text in history and updates search', async () => {
    const d = await layer.propose(priya, { ...draft, title: 'Use PostgreSQL for payment servicess' });
    const fixed = await layer.edit(priya, d.id, { title: 'Use PostgreSQL for payment services', tags: 'payments, database' });
    expect(fixed).toMatchObject({ id: d.id, status: 'active', title: 'Use PostgreSQL for payment services', tags: ['payments', 'database'] });
    expect(fixed.history.at(-1)).toMatchObject({ action: 'edited', by: 'acc-priya' });
    expect(fixed.history.at(-1)?.note).toContain('servicess');
    expect(fixed.searchText).toContain('database');
    expect((await layer.search(priya, { query: 'database' })).map((v) => v.decision.id)).toEqual([d.id]);
  });

  it('saves a tags-only edit (bug 5) and keeps it when the decision is read back', async () => {
    const d = await layer.propose(priya, { ...draft, tags: '' });
    await layer.edit(priya, d.id, { title: d.title, statement: d.statement, rationale: '', tags: 'payments, database' });
    const view = await layer.get(priya, d.id);
    expect(view.decision.tags).toEqual(['payments', 'database']);
    expect(view.decision.history.at(-1)).toMatchObject({ action: 'edited', note: 'was tags: ""' });
  });

  it('refuses other people, AI, empty statements, no-op edits and superseded decisions', async () => {
    const d = await layer.propose(priya, draft);
    await expect(layer.edit(ravi, d.id, { title: 'x' })).rejects.toMatchObject({ reason: 'not-owner-or-admin' });
    await expect(layer.edit(rovoForRavi, d.id, { title: 'x' })).rejects.toMatchObject({ reason: 'write-denied-for-ai' });
    await expect(layer.edit(priya, d.id, { statement: '  ' })).rejects.toThrow('statement is required');
    await expect(layer.edit(priya, d.id, { title: draft.title })).rejects.toThrow('Nothing changed');
    expect((await layer.edit(admin, d.id, { rationale: 'Transactions.' })).rationale).toBe('Transactions.');
    await layer.supersede(priya, d.id, { ...draft, title: 'Use Postgres 17' });
    await expect(layer.edit(priya, d.id, { title: 'y' })).rejects.toThrow("Can't edit");
  });
});

describe('Confluence import', () => {
  const page = { id: '555', title: 'Architecture meeting – March 4', url: 'https://x.atlassian.net/wiki/spaces/ENG/pages/555', createdAt: '2026-03-04T10:00:00.000Z' };
  const items = [
    { localId: 'a1', state: 'DECIDED', text: 'Use PostgreSQL, not MongoDB, for payment services.' },
    { localId: 'a2', state: 'DECIDED', text: 'Weekly on-call rotation.' },
  ];

  it('creates active decisions owned by the importer, linked to the page, and never twice', async () => {
    const first = await layer.importFromPage(priya, page, items, { projectKey: 'PAY', tags: 'payments' });
    expect(first.created.map((d) => d.id)).toEqual(['D-001', 'D-002']);
    expect(first.created[0]).toMatchObject({
      status: 'active',
      owner: 'acc-priya',
      createdVia: 'import',
      decidedAt: '2026-03-04',
      title: 'Use PostgreSQL, not MongoDB, for payment services',
      source: { type: 'confluence-page', id: '555', localId: 'a1' },
    });
    const again = await layer.importFromPage(priya, page, items, { projectKey: 'PAY' });
    expect(again.created).toHaveLength(0);
    expect(again.skipped).toHaveLength(2);
    expect((await layer.planPageImport(priya, '555', items)).map((p) => p.alreadyImportedAs)).toEqual(['D-001', 'D-002']);
  });

  it('gives each decision its own tags, plus optional shared tags (bug 4)', async () => {
    const { created } = await layer.importFromPage(priya, page, items, {
      projectKey: 'PAY',
      tags: 'architecture-meeting',
      tagsByLocalId: { a1: 'payments, database', a2: 'operations' },
    });
    expect(created.map((d) => d.tags)).toEqual([
      ['payments', 'database', 'architecture-meeting'],
      ['operations', 'architecture-meeting'],
    ]);
    const noShared = await layer.importFromPage(priya, { ...page, id: '777' }, items, { projectKey: 'PAY', tagsByLocalId: { a1: 'payments' } });
    expect(noShared.created.map((d) => d.tags)).toEqual([['payments'], []]);
  });

  it('hides the IDs of imports the caller cannot see, and refuses AI', async () => {
    env.permissions.projects['acc-priya'].HR = 'yes';
    await layer.importFromPage(priya, page, items.slice(0, 1), { projectKey: 'HR' });
    expect((await layer.planPageImport(ravi, '555', items)).map((p) => p.alreadyImportedAs)).toEqual(['another project', null]);
    await expect(layer.importFromPage(rovoForRavi, page, items, { projectKey: 'PAY' })).rejects.toMatchObject({ reason: 'write-denied-for-ai' });
  });
});

describe('D. withdrawing an active decision', () => {
  it('owner or admin can withdraw with a reason; it is recorded and stops counting', async () => {
    const d = await layer.propose(priya, draft);
    await expect(layer.withdraw(priya, d.id, '  ')).rejects.toThrow('Say why');
    const w = await layer.withdraw(priya, d.id, 'Test entry, logged by mistake');
    expect(w.status).toBe('withdrawn');
    expect(w.history.at(-1)).toMatchObject({ action: 'withdrawn', by: 'acc-priya', note: 'Test entry, logged by mistake' });
    const issue = { id: '1', key: 'PAY-1', projectKey: 'PAY', summary: 'Set up MongoDB for payments', description: '', labels: [], components: [] };
    expect((await layer.relatedToIssue(priya, issue)).conflicts).toEqual([]);
    expect(await layer.checkDraft(priya, { title: draft.title, statement: draft.statement })).toEqual([]);
    const other = await layer.propose(priya, { ...draft, title: 'Other' });
    expect((await layer.withdraw(admin, other.id, 'Duplicate')).status).toBe('withdrawn');
  });

  it('refuses other people, AI, and decisions that are not active', async () => {
    const d = await layer.propose(priya, draft);
    await expect(layer.withdraw(ravi, d.id, 'mine now')).rejects.toMatchObject({ reason: 'not-owner-or-admin' });
    await expect(layer.withdraw(rovoForRavi, d.id, 'please')).rejects.toMatchObject({ reason: 'write-denied-for-ai' });
    const pending = await layer.propose(ravi, { ...draft, owner: 'acc-priya' });
    await expect(layer.withdraw(priya, pending.id, 'not active')).rejects.toThrow("Can't withdraw");
  });
});

describe('C. checkDraft through the access layer', () => {
  it('only reports decisions the caller can see', async () => {
    env.permissions.projects['acc-priya'].HR = 'yes';
    await layer.propose(priya, { ...draft, projectKey: 'HR' });
    expect((await layer.checkDraft(priya, { title: draft.title, statement: draft.statement })).map((c) => c.relation)).toEqual(['duplicate']);
    expect(await layer.checkDraft(ravi, { title: draft.title, statement: draft.statement })).toEqual([]); // Ravi can't see HR
  });
});

describe('step 7. audit log for admins', () => {
  it('lists AI calls (newest first) to Jira admins only', async () => {
    await layer.audited(rovoForRavi, 'search-decisions', { query: 'db' }, () => layer.search(rovoForRavi, {}), (r) => r.length);
    const mcp = { ...rovoForRavi, channel: 'mcp' as const, agent: 'agent:mcp' };
    await layer.audited(mcp, 'check-conflicts', { text: 'mongo' }, () => layer.search(mcp, {}), (r) => r.length);
    const log = await layer.auditLog(admin);
    expect(log.map((e) => [e.channel, e.tool])).toEqual([
      ['mcp', 'check-conflicts'],
      ['rovo', 'search-decisions'],
    ]);
    await expect(layer.auditLog(priya)).rejects.toMatchObject({ reason: 'admin-only' });
    await expect(layer.auditLog(rovoForRavi)).rejects.toMatchObject({ reason: 'admin-only' });
  });
});

describe('audit fails closed', () => {
  const breakAudit = () => {
    env.audit.append = async () => {
      throw new Error('storage unavailable');
    };
  };

  it('refuses an allowed AI read when its audit entry cannot be written, returning no data', async () => {
    await layer.propose(priya, draft);
    breakAudit();
    const call = layer.audited(rovoForRavi, 'search-decisions', { query: 'db' }, () => layer.search(rovoForRavi, {}), (r) => r.length);
    await expect(call).rejects.toMatchObject({ name: 'AccessDeniedError', reason: 'audit-unavailable' });
    await expect(call).rejects.toThrow(/could not record this request in its audit log/);
  });

  it('refuses MCP calls the same way, and also denied calls (the audit error wins)', async () => {
    breakAudit();
    const mcp = { kind: 'ai', channel: 'mcp', accountId: 'acc-ravi', agent: 'agent:mcp' } as const;
    await expect(layer.audited(mcp, 'get-decision', { id: 'D-999' }, () => layer.get(mcp, 'D-999'), () => 1)).rejects.toMatchObject({
      reason: 'audit-unavailable',
    });
  });

  it('does not affect people using the app (they are not audited)', async () => {
    breakAudit();
    await expect(layer.audited(ravi, 'search', {}, () => layer.search(ravi, {}), (r) => r.length)).resolves.toEqual([]);
  });
});

describe('audit before writes (propose)', () => {
  const mcp = { kind: 'ai', channel: 'mcp', accountId: 'acc-ravi', agent: 'agent:mcp' } as const;
  const propose = () => layer.audited(mcp, 'propose-decisions', { title: draft.title }, () => layer.propose(mcp, draft), () => 1, { writes: true });

  it('logs one entry per proposal: written first, then replaced with the outcome', async () => {
    await propose();
    expect(env.audit.entries).toHaveLength(1);
    expect(env.audit.entries[0]).toMatchObject({ tool: 'propose-decisions', allowed: true, reason: 'ok', resultCount: 1 });
  });

  it('saves nothing when the audit entry cannot be written first', async () => {
    env.audit.append = async () => {
      throw new Error('storage unavailable');
    };
    await expect(propose()).rejects.toMatchObject({ reason: 'audit-unavailable' });
    expect(await env.repo.listAll()).toEqual([]);
  });

  it('keeps the "in progress" entry when only the outcome cannot be written, and refuses the call', async () => {
    const real = env.audit.append.bind(env.audit);
    let calls = 0;
    env.audit.append = async (e) => {
      if (++calls > 1) throw new Error('storage unavailable');
      await real(e);
    };
    await expect(propose()).rejects.toMatchObject({ reason: 'audit-unavailable' });
    expect(env.audit.entries.map((e) => e.reason)).toEqual(['in progress']);
  });
});
