import { beforeEach, describe, expect, it } from 'vitest';
import { adfToText, extractDecisionItems } from '../src/domain/adf';
import { buildDecision } from '../src/domain/decision';
import { explainMatch, matchIssue, type IssueFacts } from '../src/domain/matching';
import type { DecisionDraft } from '../src/domain/types';
import { createAccessLayer } from '../src/access/accessLayer';
import { guardrailStatusFor, guardrailView } from '../src/resolvers/guardrailView';
import { makePorts, priya, ravi, rovoForRavi } from './fakes';

const NOW = Date.UTC(2026, 2, 4);
let n = 0;
const decision = (draft: Partial<DecisionDraft>, status: 'active' | 'pending' = 'active') =>
  buildDecision({
    id: `D-${String(++n).padStart(3, '0')}`,
    draft: { title: 't', statement: 's', projectKey: 'PAY', ...draft },
    status,
    createdBy: 'acc-priya',
    createdVia: 'ui',
    now: NOW,
  });

const postgres = () =>
  decision({
    title: 'Use PostgreSQL for payment services',
    statement: 'We use PostgreSQL, not MongoDB, for all payment services.',
    rationale: 'We need multi-document transactions.',
    tags: 'payments, database',
  });
const react = () => decision({ title: 'Use React for web frontends', statement: 'All new web UIs use React.', tags: 'frontend' });
const oncall = () => decision({ title: 'Weekly on-call rotation', statement: 'On-call rotates every Monday.', tags: 'operations' });

// Ravi's ticket from the demo story.
const ravisIssue: IssueFacts = {
  id: '10042',
  key: 'PAY-42',
  projectKey: 'PAY',
  summary: 'Set up MongoDB for the new payments service',
  description: 'We want a document store for the new payment flows.',
  labels: [],
  components: [],
};

describe('adf', () => {
  const doc = {
    type: 'doc',
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'We discussed databases.' }] },
      {
        type: 'decisionList',
        content: [
          {
            type: 'decisionItem',
            attrs: { localId: 'abc', state: 'DECIDED' },
            content: [{ type: 'text', text: 'Use PostgreSQL, not MongoDB, for payment services' }],
          },
        ],
      },
    ],
  };
  it('turns ADF into plain text', () => {
    expect(adfToText(doc)).toBe('We discussed databases.\nUse PostgreSQL, not MongoDB, for payment services');
  });
  it('finds /decision items', () => {
    expect(extractDecisionItems(doc)).toEqual([
      { localId: 'abc', state: 'DECIDED', text: 'Use PostgreSQL, not MongoDB, for payment services' },
    ]);
  });
});

describe('matchIssue', () => {
  it('flags the demo conflict without any label', () => {
    const [m, ...rest] = matchIssue(ravisIssue, [postgres(), react(), oncall()]);
    expect(m.decision.title).toContain('PostgreSQL');
    expect(m.strength).toBe('strong');
    expect(m.contradictionHints).toEqual(['mongodb']); // the decision says "not MongoDB"
    expect(m.sharedWords).toEqual(expect.arrayContaining(['payment', 'service']));
    expect(rest).toHaveLength(0);
    expect(explainMatch(m)).toContain('mentions mongodb, which the decision rules out');
  });

  it('counts a label that equals a tag, and it works across projects', () => {
    const issue = { ...ravisIssue, projectKey: 'OPS', summary: 'Pick a database engine', description: '', labels: ['Payments'] };
    const [m] = matchIssue(issue, [postgres(), react()]);
    expect(m.matchedTags).toEqual(['payments']);
    expect(m.sameProject).toBe(false);
  });

  it('ignores unrelated issues, and pending or superseded decisions', () => {
    expect(matchIssue({ ...ravisIssue, summary: 'Fix login button colour', description: '' }, [postgres(), react()])).toEqual([]);
    const pending = { ...postgres(), status: 'pending' as const };
    const superseded = { ...postgres(), status: 'superseded' as const };
    expect(matchIssue(ravisIssue, [pending, superseded])).toEqual([]);
  });

  it('label equal to a tag alone is not enough: it needs a meaningful word too', () => {
    const issue = { ...ravisIssue, summary: 'Fix login button colour', description: '', labels: ['payments'] };
    expect(matchIssue(issue, [postgres(), react(), oncall()]).map((m) => m.decision.id)).toEqual([]);
  });
});

describe('accessLayer.relatedToIssue', () => {
  let env: ReturnType<typeof makePorts>;
  let layer: ReturnType<typeof createAccessLayer>;
  beforeEach(() => {
    env = makePorts();
    layer = createAccessLayer(env.ports);
    env.permissions.projects['acc-priya'] = { PAY: 'yes', HR: 'yes' };
    env.permissions.projects['acc-ravi'] = { PAY: 'yes' };
  });

  it('shows Ravi the decision he can see, and hides restricted ones from AI', async () => {
    await layer.propose(priya, { title: 'Use PostgreSQL for payments', statement: 'PostgreSQL, not MongoDB, for payment services.', projectKey: 'PAY', restricted: true });
    await layer.propose(priya, { title: 'MongoDB is fine for HR analytics', statement: 'HR analytics may use MongoDB for payment reports.', projectKey: 'HR' });
    const forRavi = await layer.relatedToIssue(ravi, ravisIssue);
    expect(forRavi.conflicts.map((m) => m.decision.projectKey)).toEqual(['PAY']); // HR decision is invisible to Ravi
    expect((await layer.relatedToIssue(rovoForRavi, ravisIssue)).conflicts).toEqual([]); // restricted → hidden from AI
  });
});

describe('decisions logged from the issue itself (bug 2)', () => {
  let env: ReturnType<typeof makePorts>;
  let layer: ReturnType<typeof createAccessLayer>;
  beforeEach(() => {
    env = makePorts();
    layer = createAccessLayer(env.ports);
    env.permissions.projects['acc-priya'] = { PAY: 'yes' };
  });

  it('are shown as "decided here", not as conflicts, and not counted in the badge', async () => {
    await layer.propose(priya, { title: 'Use PostgreSQL for payments', statement: 'PostgreSQL, not MongoDB, for payment services.', projectKey: 'PAY' });
    await layer.propose(priya, {
      title: 'Set up MongoDB for the new payments service',
      statement: 'We will use MongoDB for the new payments service.',
      projectKey: 'PAY',
      source: { type: 'jira-issue', id: ravisIssue.id, url: null },
    });
    const result = await layer.relatedToIssue(priya, ravisIssue);
    expect(result.conflicts.map((m) => m.decision.id)).toEqual(['D-001']);
    expect(result.decidedHere.map((d) => d.id)).toEqual(['D-002']);
    expect(guardrailStatusFor(result.conflicts.filter((m) => m.strength === 'strong').length).status.value.label).toBe('1 warning');
    // ...and the same decision IS a conflict on a different issue.
    const other = await layer.relatedToIssue(priya, { ...ravisIssue, id: '99999', key: 'PAY-99' });
    expect(other.conflicts.map((m) => m.decision.id)).toContain('D-002');
  });
});

describe('guardrail panel view (bug 1)', () => {
  it('shows the owner name for conflicts and decided-here cards', () => {
    const d = postgres();
    const owned = { ...d, owner: '557058:aaaa-bbbb' };
    const view = guardrailView(
      'PAY-42',
      { conflicts: matchIssue(ravisIssue, [owned]), decidedHere: [{ ...owned, id: 'D-900' }] },
      { '557058:aaaa-bbbb': 'Ritika Sewaramani' },
    );
    expect(view.conflicts[0]).toMatchObject({ owner: '557058:aaaa-bbbb', ownerName: 'Ritika Sewaramani' });
    expect(view.conflicts[0].why).toContain('mongodb');
    expect(view.decidedHere[0]).toMatchObject({ id: 'D-900', ownerName: 'Ritika Sewaramani', why: '' });
    expect(view.matches).toEqual(view.conflicts);
  });

  it('says "Unknown user" (never "No owner") when the name lookup fails, and null only without an owner', () => {
    const owned = { ...postgres(), owner: '557058:cccc' };
    expect(guardrailView('PAY-42', { conflicts: matchIssue(ravisIssue, [owned]), decidedHere: [] }, {}).conflicts[0].ownerName).toBe('Unknown user');
    const noOwner = { ...postgres(), owner: null };
    expect(guardrailView('PAY-42', { conflicts: matchIssue(ravisIssue, [noOwner]), decidedHere: [] }, {}).conflicts[0].ownerName).toBeNull();
  });

  it('badge labels stay short', () => {
    expect(guardrailStatusFor(0).status.value.label).toBe('No conflicts');
    expect(guardrailStatusFor(3).status.value.label).toBe('3 warnings');
    expect(guardrailStatusFor(0, 2).status.value).toEqual({ label: '2 related', type: 'default' });
  });
});

// ---------- A: fewer false positives, aliases ----------
import { checkDraft, ledgerInconsistencies } from '../src/domain/matching';
import { ruledOutTerms, tokenize } from '../src/domain/text';

describe('A. tokenizer aliases and plurals', () => {
  it('maps tech aliases and keeps words that only look plural', () => {
    expect(tokenize('postgres Postgres mongo k8s js payments services')).toEqual([
      'postgresql',
      'mongodb',
      'kubernetes',
      'javascript',
      'payment',
      'service',
    ]);
    expect(tokenize('Redis kubernetes analytics status')).toEqual(['redis', 'kubernetes', 'analytics', 'status']);
  });
  it('finds terms a decision rules out', () => {
    expect([...ruledOutTerms('We use PostgreSQL, not MongoDB, for all payment services.')]).toEqual(['mongodb']);
    expect([...ruledOutTerms('Use REST instead of GraphQL')]).toEqual(['graphql']);
  });
});

describe('A. guardrail strength (the KAN-3 / KAN-5 cases)', () => {
  // A ledger like the demo site: several payment decisions, so "payment" is a common word here.
  const ledger = () => [
    postgres(),
    decision({ title: 'Use PostgreSQL for payment services', statement: 'PostgreSQL for the payment ledger service.', tags: 'payments' }),
    decision({ title: 'Payment retries', statement: 'Payment webhooks retry 3 times with backoff.', tags: 'payments' }),
    decision({ title: 'Redis for session caching', statement: 'Agreed: we use Redis for session caching.', tags: 'caching' }),
    oncall(),
  ];
  const issue = (summary: string): IssueFacts => ({ ...ravisIssue, id: '1', key: 'KAN-5', projectKey: 'PAY', summary, description: '' });

  it('a single common word never matches', () => {
    expect(matchIssue(issue('Payment page typo'), ledger())).toEqual([]);
  });

  it('"use postgres for payments" is related to the PostgreSQL decisions, but not a warning', () => {
    const matches = matchIssue(issue('use postgres for payments'), ledger());
    expect(matches.length).toBeGreaterThan(0);
    expect(matches.every((m) => m.strength === 'related')).toBe(true);
    expect(matches.map((m) => m.decision.title)).not.toContain('Payment retries');
  });

  it('"Set up MongoDB for the new payments service" is a strong match: it uses what a decision rules out', () => {
    const [m] = matchIssue(issue('Set up MongoDB for the new payments service'), ledger());
    expect(m.strength).toBe('strong');
    expect(m.contradictionHints).toEqual(['mongodb']);
  });

  it('an issue that drops what a decision chose is flagged too', () => {
    const [m] = matchIssue(issue('Replace PostgreSQL with MongoDB in payments'), ledger());
    expect(m.contradictionHints).toContain('postgresql');
  });
});

// ---------- C: checking a new decision against existing ones ----------
describe('C. checkDraft', () => {
  it('flags a near-identical decision as a duplicate', () => {
    const [c] = checkDraft({ title: 'Use PostgreSQL for payment services', statement: 'We use PostgreSQL, not MongoDB, for all payment services.' }, [postgres()]);
    expect(c.relation).toBe('duplicate');
  });

  it('flags the D-004 case ("Set up MongoDB for the new payments service") as a possible contradiction', () => {
    const [c] = checkDraft(
      { title: 'Set up MongoDB for the new payments service', statement: 'We will run MongoDB for the new payments service.', projectKey: 'PAY' },
      [postgres(), react(), oncall()],
    );
    expect(c).toMatchObject({ relation: 'possible-contradiction' });
    expect(c.decision.title).toContain('PostgreSQL');
  });

  it('ignores excluded, inactive and unrelated decisions', () => {
    const d = postgres();
    expect(checkDraft({ title: d.title, statement: d.statement }, [d], [d.id])).toEqual([]);
    expect(checkDraft({ title: d.title, statement: d.statement }, [{ ...d, status: 'withdrawn' }])).toEqual([]);
    expect(checkDraft({ title: 'Weekly demo on Fridays', statement: 'Demo every Friday.' }, [d])).toEqual([]);
  });

  it('finds active decisions that contradict each other (ledger inconsistency)', () => {
    const mongo = decision({ title: 'Set up MongoDB for the new payments service', statement: 'MongoDB for the new payments service.' });
    const pairs = ledgerInconsistencies([postgres(), mongo, react()]);
    expect(pairs.map((p) => [p.a.title, p.b.title, p.term])).toEqual([
      ['Use PostgreSQL for payment services', 'Set up MongoDB for the new payments service', 'mongodb'],
    ]);
  });
});

// ---------- ledger default filter ----------
import { searchDecisions } from '../src/domain/search';

describe('ledger status filter "Active + Pending"', () => {
  it('hides withdrawn, superseded and rejected decisions unless chosen', () => {
    const active = decision({ title: 'A' });
    const pending = decision({ title: 'P' }, 'pending');
    const others = (['withdrawn', 'superseded', 'rejected'] as const).map((status) => ({ ...decision({ title: status }), status }));
    const all = [active, pending, ...others];
    expect(searchDecisions(all, { status: 'current' }).map((d) => d.title).sort()).toEqual(['A', 'P']);
    expect(searchDecisions(all, { status: 'withdrawn' }).map((d) => d.title)).toEqual(['withdrawn']);
    expect(searchDecisions(all, { status: 'all' })).toHaveLength(5);
  });
});
