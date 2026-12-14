/**
 * Decision Memory admin page (Jira settings → Apps). Shows the AI audit log: every call the Rovo
 * agent or an external MCP client made, for whom, what it asked, and whether it was allowed.
 * Also explains how to connect an MCP client (Claude, Cursor…) to the app's tools.
 */
import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  Code,
  DynamicTable,
  EmptyState,
  Heading,
  Inline,
  Lozenge,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Text,
} from '@forge/react';
import type { AuditEntry } from '../domain/types';
import { call, ErrorBox } from './components/common';

type Row = AuditEntry & { userName: string | null };
interface AuditData {
  entries: Row[];
  mcpUrl: string | null;
}

const CHANNELS = [
  { label: 'All channels', value: 'all' },
  { label: 'Rovo agent', value: 'rovo' },
  { label: 'MCP clients', value: 'mcp' },
];
const RESULTS = [
  { label: 'Allowed and denied', value: 'all' },
  { label: 'Denied only', value: 'denied' },
];

const when = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ');

function AuditTable({ rows }: { rows: Row[] }) {
  return (
    <DynamicTable
      caption={`${rows.length} AI calls`}
      head={{
        cells: [
          { key: 'at', content: 'When (UTC)', width: 14, isSortable: false },
          { key: 'channel', content: 'Channel', width: 8 },
          { key: 'user', content: 'On behalf of', width: 14 },
          { key: 'tool', content: 'Tool', width: 16 },
          { key: 'params', content: 'Asked for', width: 28 },
          { key: 'result', content: 'Result', width: 20 },
        ],
      }}
      rows={rows.map((e, i) => ({
        key: `${e.at}-${i}`,
        cells: [
          { key: 'at', content: when(e.at) },
          { key: 'channel', content: <Lozenge appearance={e.channel === 'mcp' ? 'new' : 'inprogress'}>{e.channel.toUpperCase()}</Lozenge> },
          { key: 'user', content: e.userName ?? (e.accountId ? 'Unknown user' : 'No user') },
          { key: 'tool', content: e.tool },
          { key: 'params', content: e.params.length > 120 ? `${e.params.slice(0, 120)}…` : e.params },
          {
            key: 'result',
            content: (
              <Inline space="space.050" alignBlock="center" shouldWrap>
                <Lozenge appearance={e.allowed ? 'success' : 'removed'}>{e.allowed ? 'Allowed' : 'Denied'}</Lozenge>
                <Text>{e.allowed ? `${e.resultCount} result${e.resultCount === 1 ? '' : 's'}` : e.reason}</Text>
              </Inline>
            ),
          },
        ],
      }))}
      rowsPerPage={25}
      emptyView={<EmptyState header="No AI calls yet" description="Calls by the Rovo agent or MCP clients will appear here." />}
    />
  );
}

function McpHelp({ url }: { url: string | null }) {
  return (
    <SectionMessage appearance="information" title="Connect an MCP client (Preview)">
      <Stack space="space.100">
        <Text>
          Decision Memory exposes 4 tools to MCP clients such as Claude or Cursor: search decisions, get a decision, check a plan
          for conflicts, and propose decisions (saved as pending; a person approves them here in Jira). Clients act as the
          signed-in user and see only what that user may see.
        </Text>
        <Text>
          1. An org or site admin turns the tools on: Atlassian Administration → Apps → Sites → this site → Connected apps →
          Decision Memory → Tools. They are off by default.
        </Text>
        <Text>2. Add this URL as a remote (HTTP) MCP server in the client, then sign in and approve access:</Text>
        <Text>{url ? <Code>{url}</Code> : '(https://mcp.atlassian.com/forge/ followed by the app ID)'}</Text>
        <Text>Every call is listed below with the channel MCP.</Text>
      </Stack>
    </SectionMessage>
  );
}

function AdminPage() {
  const [data, setData] = useState<AuditData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [channel, setChannel] = useState('all');
  const [result, setResult] = useState('all');

  const load = useCallback(async () => {
    setLoading(true);
    const res = await call<AuditData>('auditLog', { limit: 300 });
    setLoading(false);
    if (res.ok) {
      setData(res.data);
      setError(null);
    } else setError(res.error);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const rows = (data?.entries ?? []).filter(
    (e) => (channel === 'all' || e.channel === channel) && (result === 'all' || !e.allowed),
  );

  return (
    <Stack space="space.200">
      <Text>
        Every request from the Rovo agent or an MCP client goes through the same access checks as people, and is recorded here,
        allowed or denied. AI can only read decisions and propose new ones; it never approves, edits or withdraws.
      </Text>
      <ErrorBox error={error} onRetry={load} />
      <McpHelp url={data?.mcpUrl ?? null} />
      <Heading size="small">AI audit log</Heading>
      <Inline space="space.100" alignBlock="center">
        <Box xcss={{ width: '200px' }}>
          <Select
            inputId="dm-audit-channel"
            options={CHANNELS}
            value={CHANNELS.find((o) => o.value === channel)}
            onChange={(o: { value: string }) => setChannel(o.value)}
          />
        </Box>
        <Box xcss={{ width: '220px' }}>
          <Select
            inputId="dm-audit-result"
            options={RESULTS}
            value={RESULTS.find((o) => o.value === result)}
            onChange={(o: { value: string }) => setResult(o.value)}
          />
        </Box>
        <Button onClick={load} isDisabled={loading}>
          Refresh
        </Button>
      </Inline>
      {loading && !data ? <Spinner label="Loading the audit log" /> : <AuditTable rows={rows} />}
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <AdminPage />
  </React.StrictMode>,
);
