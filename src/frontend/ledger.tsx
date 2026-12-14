/**
 * Decision Memory ledger (Jira global page, UI Kit).
 * Tabs: Decisions (search + filters) · Pending approval · Log a decision · Import from Confluence.
 * Clicking "Open" shows one decision: details, source, history, supersede chain, and the
 * Approve / Reject / Edit / Withdraw / Supersede buttons when the current user is allowed to use them.
 */
import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  ButtonGroup,
  DynamicTable,
  EmptyState,
  Heading,
  Inline,
  Label,
  Link,
  Lozenge,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  ModalTransition,
  RequiredAsterisk,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Strong,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Tag,
  TagGroup,
  Text,
  TextArea,
  Textfield,
  Tooltip,
  User,
} from '@forge/react';
import type { Decision, DecisionStatus } from '../domain/types';
import { call, DecisionForm, ErrorBox, StatusLozenge } from './components/common';
import { ImportTab } from './components/ImportTab';
import { WhoToTalkTo } from './components/WhoToTalkTo';
import { RelatedDecisions, useRelatedDecisions } from './components/RelatedDecisions';

// ---------- data access ----------

interface Row {
  id: string;
  title: string;
  status: DecisionStatus;
  owner: string | null;
  ownerName: string | null;
  decidedAt: string;
  tags: string[];
  projectKey: string;
  restricted: boolean;
  createdVia: string;
  unverifiedSource: boolean;
}

interface Boot {
  accountId: string;
  isAdmin: boolean;
  projects: { key: string; name: string }[];
}

interface DecisionView {
  decision: Decision;
  unverifiedSource: boolean;
  canDecide: boolean;
  chain: Decision[];
}

// ---------- small presentational pieces ----------

const Tags = ({ tags }: { tags: string[] }) =>
  tags.length ? (
    <TagGroup>
      {tags.map((t) => (
        <Tag key={t} text={t} />
      ))}
    </TagGroup>
  ) : (
    <Text>—</Text>
  );

const STATUS_OPTIONS = [
  { label: 'Active + Pending', value: 'current' },
  { label: 'All statuses', value: 'all' },
  { label: 'Active', value: 'active' },
  { label: 'Pending', value: 'pending' },
  { label: 'Superseded', value: 'superseded' },
  { label: 'Rejected', value: 'rejected' },
  { label: 'Withdrawn', value: 'withdrawn' },
];

// ---------- decision table ----------

interface Empty {
  header: string;
  description?: string;
}

function DecisionTable({ rows, loading, onOpen, empty }: { rows: Row[]; loading: boolean; onOpen: (id: string) => void; empty: Empty }) {
  return (
    <DynamicTable
      label="Decisions"
      isFixedSize
      isLoading={loading}
      rowsPerPage={20}
      emptyView={<EmptyState header={empty.header} description={empty.description} />}
      head={{
        cells: [
          // Widths are percentages, sized for a laptop screen: the short columns fit their content
          // without wrapping (a date, a status lozenge, an avatar, the Open button) and the title
          // takes what is left.
          { key: 'id', content: 'ID', isSortable: true, width: 7 },
          { key: 'title', content: 'Title', isSortable: true, width: 35 },
          { key: 'status', content: 'Status', width: 12 },
          { key: 'owner', content: 'Owner', width: 7 },
          { key: 'date', content: 'Decided', isSortable: true, width: 11 },
          { key: 'project', content: 'Project', width: 7 },
          { key: 'tags', content: 'Tags', width: 12 },
          { key: 'open', content: '', width: 9 },
        ],
      }}
      rows={rows.map((r) => ({
        key: r.id,
        cells: [
          { key: r.id.replace(/\d+/, (n) => n.padStart(6, '0')), content: r.id },
          { key: r.title, content: r.restricted ? `🔒 ${r.title}` : r.title },
          { key: r.status, content: <StatusLozenge status={r.status} /> },
          {
            key: r.ownerName ?? r.owner ?? '',
            content: r.owner ? (
              <Tooltip content={r.ownerName ?? 'Owner'}>
                <User accountId={r.owner} hideDisplayName />
              </Tooltip>
            ) : (
              '—'
            ),
          },
          { key: r.decidedAt, content: <Text maxLines={1}>{r.decidedAt}</Text> },
          { key: r.projectKey, content: r.projectKey },
          { key: r.tags.join(','), content: r.tags.length ? r.tags.join(', ') : '—' },
          { key: 'open', content: <Button spacing="compact" onClick={() => onOpen(r.id)}>Open</Button> },
        ],
      }))}
    />
  );
}

// ---------- decision detail ----------

function DecisionDetail({
  id,
  boot,
  onClose,
  onChanged,
  onOpen,
}: {
  id: string;
  boot: Boot;
  onClose: () => void;
  onChanged: () => void;
  onOpen: (id: string) => void;
}) {
  const [view, setView] = useState<DecisionView | null>(null);
  const [error, setError] = useState<string | null>(null);
  // view = read-only details; edit = fix wording in place; supersede = record a new decision that replaces it
  const [mode, setMode] = useState<'view' | 'edit' | 'supersede' | 'withdraw'>('view');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await call<DecisionView>('get', { id });
    if (res.ok) setView(res.data);
    else setError(res.error);
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  const act = async (name: 'approve' | 'reject') => {
    setBusy(true);
    const res = await call<Decision>(name, { id });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    onChanged();
    load();
  };

  const d = view?.decision;
  // Pending proposals (often from Rovo): show what they duplicate or may contradict before approval.
  const pendingChecks = useRelatedDecisions(
    d ? { title: d.title, statement: d.statement, rationale: d.rationale, tags: d.tags, projectKey: d.projectKey } : {},
    d ? [d.id] : [],
    Boolean(d && d.status === 'pending' && view?.canDecide),
  );

  const doWithdraw = async () => {
    if (!d) return;
    if (reason.trim().length < 3) return setError('Say why you are withdrawing this decision.');
    setBusy(true);
    const res = await call<Decision>('withdraw', { id: d.id, reason });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    setMode('view');
    setReason('');
    onChanged();
    load();
  };

  return (
    <ModalTransition>
      <Modal onClose={onClose} width="large">
        <ModalHeader>
          <ModalTitle>{d ? `${d.id}: ${d.title}` : id}</ModalTitle>
        </ModalHeader>
        <ModalBody>
          <Stack space="space.200">
            <ErrorBox error={error} onRetry={view ? undefined : () => { setError(null); load(); }} />
            {!d && !error && <Spinner label="Loading decision" />}
            {d && mode === 'view' && (
              <Stack space="space.200">
                <Inline space="space.100" alignBlock="center">
                  <StatusLozenge status={d.status} />
                  {d.restricted && <Lozenge appearance="removed">restricted</Lozenge>}
                  <Text>
                    Project {d.projectKey} · decided {d.decidedAt} · via {d.createdVia}
                  </Text>
                </Inline>
                {view?.unverifiedSource && (
                  <SectionMessage appearance="warning">
                    <Text>We could not confirm who can see the source of this decision. Only you (the owner) see it here.</Text>
                  </SectionMessage>
                )}
                {d.status === 'pending' && pendingChecks.length > 0 && (
                  <Stack space="space.050">
                    <Heading size="xsmall">Before you approve</Heading>
                    <RelatedDecisions related={pendingChecks} draft={d} onOpen={(other) => onOpen(other)} />
                  </Stack>
                )}
                <Stack space="space.050">
                  <Heading size="xsmall">Decision</Heading>
                  <Text>{d.statement}</Text>
                </Stack>
                {d.rationale && (
                  <Stack space="space.050">
                    <Heading size="xsmall">Why</Heading>
                    <Text>{d.rationale}</Text>
                  </Stack>
                )}
                <Stack space="space.050">
                  <Heading size="xsmall">Tags</Heading>
                  <Tags tags={d.tags} />
                </Stack>
                <WhoToTalkTo owner={d.owner} sourceType={d.source.type} sourceId={d.source.id} />
                {d.source.url && (
                  <Text>
                    <Link href={d.source.url} openNewTab>
                      Jump to where it was decided
                    </Link>
                  </Text>
                )}
                {d.source.excerpt && (
                  <Text>
                    <Strong>Excerpt:</Strong> “{d.source.excerpt}”
                  </Text>
                )}
                {view && view.chain.length > 1 && (
                  <Stack space="space.050">
                    <Heading size="xsmall">Supersede chain</Heading>
                    <Text>{view.chain.map((c) => `${c.id} (${c.status})`).join('  →  ')}</Text>
                  </Stack>
                )}
                <Stack space="space.050">
                  <Heading size="xsmall">History</Heading>
                  {[...d.history].reverse().map((h, i) => (
                    <Text key={i}>
                      {new Date(h.at).toISOString().slice(0, 16).replace('T', ' ')} · {h.action}
                      {h.note ? ` (${h.note})` : ''}{h.by.startsWith('agent:') ? ` · ${h.by}` : ''}
                    </Text>
                  ))}
                </Stack>
              </Stack>
            )}
            {d && mode === 'withdraw' && (
              <Stack space="space.100">
                <SectionMessage appearance="warning" title={`Withdraw ${d.id}?`}>
                  <Text>
                    Use this only for a decision that should never have been recorded (for example, logged by mistake).
                    It stops counting everywhere, but stays in the ledger with your reason. If the team changed its mind,
                    use Supersede instead.
                  </Text>
                </SectionMessage>
                <Label labelFor="dm-withdraw-reason">
                  Reason
                  <RequiredAsterisk />
                </Label>
                <TextArea
                  id="dm-withdraw-reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. Test entry, logged by mistake"
                />
                <Inline space="space.100">
                  <Button appearance="danger" onClick={doWithdraw} isDisabled={busy}>
                    {busy ? 'Withdrawing…' : `Withdraw ${d.id}`}
                  </Button>
                  <Button appearance="subtle" onClick={() => setMode('view')}>
                    Cancel
                  </Button>
                </Inline>
              </Stack>
            )}
            {d && mode === 'edit' && (
              <Stack space="space.100">
                <Text>
                  Fix typos or unclear wording. The meaning must stay the same: if the team changed its mind, use
                  Supersede instead. The old wording is kept in the history.
                </Text>
                <DecisionForm
                  projects={boot.projects}
                  initial={d}
                  wordingOnly
                  submitLabel="Save changes"
                  onCancel={() => setMode('view')}
                  onSubmit={async (draft) => {
                    const { title, statement, rationale, tags } = draft;
                    const res = await call<Decision>('edit', { id: d.id, changes: { title, statement, rationale, tags } });
                    if (!res.ok) return res.error;
                    setMode('view');
                    onChanged();
                    load();
                    return null;
                  }}
                />
              </Stack>
            )}
            {d && mode === 'supersede' && (
              <Stack space="space.100">
                <Text>
                  Write the decision that replaces {d.id}. When you save, {d.id} becomes “superseded” and links to the new one.
                </Text>
                <DecisionForm
                  projects={boot.projects}
                  initial={{ ...d, decidedAt: undefined }}
                  excludeIds={[d.id]}
                  onOpenDecision={onOpen}
                  submitLabel={`Save and supersede ${d.id}`}
                  onCancel={() => setMode('view')}
                  onSubmit={async (draft) => {
                    const res = await call<Decision>('supersede', { id: d.id, draft });
                    if (!res.ok) return res.error;
                    setMode('view');
                    onChanged();
                    onClose();
                    return null;
                  }}
                />
              </Stack>
            )}
          </Stack>
        </ModalBody>
        <ModalFooter>
          <ButtonGroup>
            {d && view?.canDecide && d.status === 'pending' && (
              <>
                <Button appearance="primary" isDisabled={busy} onClick={() => act('approve')}>
                  Approve
                </Button>
                <Button appearance="danger" isDisabled={busy} onClick={() => act('reject')}>
                  Reject
                </Button>
              </>
            )}
            {d && view?.canDecide && (d.status === 'active' || d.status === 'pending') && mode === 'view' && (
              <Button onClick={() => setMode('edit')}>Edit wording</Button>
            )}
            {d && view?.canDecide && d.status === 'active' && mode === 'view' && (
              <Button onClick={() => setMode('supersede')}>Supersede…</Button>
            )}
            {d && view?.canDecide && d.status === 'active' && mode === 'view' && (
              <Button appearance="subtle" onClick={() => setMode('withdraw')}>
                Withdraw…
              </Button>
            )}
            <Button appearance="subtle" onClick={onClose}>
              Close
            </Button>
          </ButtonGroup>
        </ModalFooter>
      </Modal>
    </ModalTransition>
  );
}

// ---------- tabs ----------

function emptyFor(pendingOnly: boolean | undefined, filtered: boolean): Empty {
  if (pendingOnly) return { header: 'Nothing waiting for approval', description: 'Decisions proposed by Rovo or by colleagues appear here until their owner approves them.' };
  if (filtered) return { header: 'No decisions match', description: 'Try other words, or clear the filters.' };
  return {
    header: 'No decisions yet',
    description: 'Log one in "Log a decision", import a meeting page in "Import from Confluence", or ask the Decision Memory agent in Rovo to extract decisions from meeting notes.',
  };
}

function DecisionsTab({ boot, refresh, onOpen, pendingOnly }: { boot: Boot; refresh: number; onOpen: (id: string) => void; pendingOnly?: boolean }) {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState(pendingOnly ? 'pending' : 'current'); // withdrawn / superseded only when chosen
  const [projectKey, setProjectKey] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await call<Row[]>('search', { query, status, projectKey: projectKey || undefined });
    setLoading(false);
    if (res.ok) {
      setError(null);
      setRows(res.data);
    } else setError(res.error);
  }, [query, status, projectKey]);

  useEffect(() => {
    load();
  }, [refresh, status, projectKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const projectOptions = [{ label: 'All projects', value: '' }, ...boot.projects.map((p) => ({ label: p.key, value: p.key }))];

  return (
    <Stack space="space.200">
      {!pendingOnly && (
        <Inline space="space.100" alignBlock="end" shouldWrap>
          <Stack space="space.050">
            <Label labelFor="dm-search">Search</Label>
            <Textfield
              id="dm-search"
              placeholder="e.g. mongodb payments, or D-007"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </Stack>
          <Button onClick={load}>Search</Button>
          {query && (
            <Button appearance="subtle" onClick={() => setQuery('')}>
              Clear
            </Button>
          )}
          <Stack space="space.050">
            <Label labelFor="dm-status">Status</Label>
            <Select inputId="dm-status" options={STATUS_OPTIONS} value={STATUS_OPTIONS.find((o) => o.value === status)} onChange={(o: { value: string }) => setStatus(o.value)} />
          </Stack>
          <Stack space="space.050">
            <Label labelFor="dm-project">Project</Label>
            <Select inputId="dm-project" options={projectOptions} value={projectOptions.find((o) => o.value === projectKey)} onChange={(o: { value: string }) => setProjectKey(o.value)} />
          </Stack>
        </Inline>
      )}
      {pendingOnly && (
        <Text>Proposals waiting for a person to approve them. You can approve the ones you own{boot.isAdmin ? ' (and, as a Jira admin, any of them)' : ''}.</Text>
      )}
      <ErrorBox error={error} onRetry={load} />
      <DecisionTable rows={rows} loading={loading} onOpen={onOpen} empty={emptyFor(pendingOnly, Boolean(query || projectKey || status !== 'current'))} />
    </Stack>
  );
}

function LogTab({ boot, onCreated, onOpen }: { boot: Boot; onCreated: (d: Decision) => void; onOpen: (id: string) => void }) {
  const [created, setCreated] = useState<Decision | null>(null);
  const [formKey, setFormKey] = useState(0);

  if (boot.projects.length === 0) {
    return <EmptyState header="No Jira projects" description="You need access to at least one Jira project to log a decision." />;
  }
  return (
    <Stack space="space.200">
      {created && (
        <SectionMessage appearance="success" title={`Saved as ${created.id}`}>
          <Text>
            {created.status === 'active'
              ? 'It is active now.'
              : 'It is pending until the owner (or a Jira admin) approves it.'}
          </Text>
        </SectionMessage>
      )}
      <DecisionForm
        key={formKey}
        projects={boot.projects}
        submitLabel="Log decision"
        onOpenDecision={onOpen}
        onSupersede={async (oldId, draft) => {
          const res = await call<Decision>('supersede', { id: oldId, draft });
          if (!res.ok) return res.error;
          setCreated(res.data);
          setFormKey((k) => k + 1);
          onCreated(res.data);
          return null;
        }}
        onSubmit={async (draft) => {
          const res = await call<Decision>('create', { draft });
          if (!res.ok) return res.error;
          setCreated(res.data);
          setFormKey((k) => k + 1); // clear the form
          onCreated(res.data);
          return null;
        }}
      />
    </Stack>
  );
}

// ---------- app ----------

const App = () => {
  const [boot, setBoot] = useState<Boot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const bump = () => setRefresh((n) => n + 1);

  const [pending, setPending] = useState<number | null>(null);

  const start = useCallback(() => {
    setError(null);
    call<Boot>('bootstrap').then((res) => (res.ok ? setBoot(res.data) : setError(res.error)));
  }, []);
  useEffect(start, [start]);

  // Count for the "Pending approval" tab label; refreshed after every change.
  useEffect(() => {
    if (!boot) return;
    call<Row[]>('search', { status: 'pending' }).then((res) => setPending(res.ok ? res.data.length : null));
  }, [boot, refresh]);

  if (error) return <ErrorBox error={error} onRetry={start} />;
  if (!boot) return <Spinner label="Loading Decision Memory" />;

  return (
    <Stack space="space.200">
      <Text>Your team's decisions, where they came from, and what replaced them.</Text>
      <Tabs id="dm-tabs">
        <TabList>
          <Tab>Decisions</Tab>
          <Tab>{pending ? `Pending approval (${pending})` : 'Pending approval'}</Tab>
          <Tab>Log a decision</Tab>
          <Tab>Import from Confluence</Tab>
        </TabList>
        <TabPanel>
          <Box padding="space.200">
            <DecisionsTab boot={boot} refresh={refresh} onOpen={setOpenId} />
          </Box>
        </TabPanel>
        <TabPanel>
          <Box padding="space.200">
            <DecisionsTab boot={boot} refresh={refresh} onOpen={setOpenId} pendingOnly />
          </Box>
        </TabPanel>
        <TabPanel>
          <Box padding="space.200">
            <LogTab boot={boot} onCreated={bump} onOpen={setOpenId} />
          </Box>
        </TabPanel>
        <TabPanel>
          <Box padding="space.200">
            <ImportTab projects={boot.projects} onImported={bump} />
          </Box>
        </TabPanel>
      </Tabs>
      {openId && <DecisionDetail key={openId} id={openId} boot={boot} onClose={() => setOpenId(null)} onChanged={bump} onOpen={setOpenId} />}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
