/**
 * Issue guardrail (jira:issueContext panel in the issue sidebar).
 * Shows the team decisions this issue may go against, and why each one was flagged.
 * The matching is plain code (tags, labels and shared keywords), no AI.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { useContributors } from './components/WhoToTalkTo';
import ForgeReconciler, {
  Box,
  Button,
  Heading,
  Inline,
  Link,
  SectionMessage,
  Spinner,
  Stack,
  Strong,
  Text,
  User,
} from '@forge/react';
import { rovo } from '@forge/bridge';
import { call, ErrorBox } from './components/common';
import { LogFromIssue } from './components/LogFromIssue';

/** Sent with every call so `forge logs` can tell this panel from a version cached by Jira. */
const UI_VERSION = 'guardrail@5';

interface GuardrailMatch {
  id: string;
  title: string;
  statement: string;
  ownerName: string | null;
  decidedAt: string;
  status: string;
  sourceUrl: string | null;
  sourceType?: string;
  sourceId?: string | null;
  owner?: string | null;
  score: number;
  why: string;
}

/** For warnings: people who worked on the page where the decision was made (Teamwork Graph). */
function AlsoAsk({ m }: { m: GuardrailMatch }) {
  const people = useContributors(m.owner ?? null, m.sourceType ?? '', m.sourceId ?? null);
  if (people.length === 0) return null;
  return (
    <Stack space="space.050">
      <Text>Also worked on it:</Text>
      <Inline space="space.100" shouldWrap>
        {people.slice(0, 3).map((id) => (
          <User key={id} accountId={id} />
        ))}
      </Inline>
    </Stack>
  );
}

interface Guardrail {
  issueKey: string;
  conflicts: GuardrailMatch[]; // strong matches
  related: GuardrailMatch[]; // weaker matches, not yet checked
  decidedHere: GuardrailMatch[];
}

// The Rovo agent declared in manifest.yml (rovo:agent key + name).
const AGENT = { type: 'forge' as const, agentKey: 'decision-memory', agentName: 'Decision Memory' };

const shorten = (text: string, max = 220) => (text.length > max ? `${text.slice(0, max)}…` : text);

function MatchCard({ m, askPeople = false }: { m: GuardrailMatch; askPeople?: boolean }) {
  return (
    <Box padding="space.100" backgroundColor="color.background.neutral.subtle">
      <Stack space="space.050">
        <Text>
          <Strong>
            {m.id}: {m.title}
          </Strong>
        </Text>
        <Text>“{shorten(m.statement)}”</Text>
        <Text>{`${m.ownerName ?? 'No owner'} · decided ${m.decidedAt}`}</Text>
        {m.why && <Text>Why flagged: {m.why}</Text>}
        {askPeople && <AlsoAsk m={m} />}
        {m.sourceUrl && (
          <Text>
            <Link href={m.sourceUrl} openNewTab>
              See where it was decided
            </Link>
          </Text>
        )}
      </Stack>
    </Box>
  );
}

const App = () => {
  const [data, setData] = useState<Guardrail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [logging, setLogging] = useState(false);
  const [rovoOn, setRovoOn] = useState(false);

  useEffect(() => {
    rovo.isEnabled().then(setRovoOn).catch(() => setRovoOn(false)); // no Rovo on the site → no button
  }, []);

  const askRovo = () => {
    if (!data) return;
    const ids = [...data.conflicts, ...data.related].map((m) => m.id).join(', ');
    const prompt = ids
      ? `Check ${data.issueKey} against our team decisions ${ids}. For each, is the issue aligned, contradicting or unrelated?`
      : `Check ${data.issueKey} for conflicts with our team decisions.`;
    rovo.open({ ...AGENT, prompt }).catch(() => setError('Could not open Rovo chat.'));
  };

  const load = useCallback(async () => {
    setLoading(true);
    const res = await call<Guardrail>('guardrail', { ui: UI_VERSION });
    setLoading(false);
    if (res.ok) {
      setError(null);
      setData(res.data);
    } else setError(res.error);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (logging) {
    return (
      <Stack space="space.100">
        <LogFromIssue />
        <Inline>
          <Button appearance="subtle" onClick={() => { setLogging(false); load(); }}>
            Back
          </Button>
        </Inline>
      </Stack>
    );
  }

  return (
    <Stack space="space.150">
      <ErrorBox error={error} onRetry={load} />
      {loading && !data && <Spinner label="Checking team decisions" />}
      {data && data.conflicts.length === 0 && data.related.length === 0 && (
        <SectionMessage appearance="success" title="No conflicts found">
          <Text>None of your team's active decisions look related to {data.issueKey}.</Text>
        </SectionMessage>
      )}
      {data && data.conflicts.length > 0 && (
        <Stack space="space.100">
          <SectionMessage
            appearance="warning"
            title={`${data.issueKey} may go against ${data.conflicts.length === 1 ? 'a team decision' : `${data.conflicts.length} team decisions`}`}
          >
            <Text>
              Strong match with what the team decided. Check before you start; if the decision no longer fits, talk to its
              owner or supersede it in the ledger.
            </Text>
          </SectionMessage>
          {data.conflicts.map((m) => (
            <MatchCard key={m.id} m={m} askPeople />
          ))}
        </Stack>
      )}
      {data && data.related.length > 0 && (
        <Stack space="space.100">
          <Heading size="xsmall">Related decisions (not yet checked)</Heading>
          <Text>
            These share keywords with {data.issueKey}. Keywords can't tell whether the issue agrees or disagrees
            {rovoOn ? '; ask Rovo for a verdict.' : '.'}
          </Text>
          {data.related.map((m) => (
            <MatchCard key={m.id} m={m} />
          ))}
        </Stack>
      )}
      {data && data.decidedHere.length > 0 && (
        <Stack space="space.100">
          <Heading size="xsmall">Decided on this issue</Heading>
          {data.decidedHere.map((m) => (
            <MatchCard key={m.id} m={m} />
          ))}
        </Stack>
      )}
      <Inline space="space.100" shouldWrap>
        {rovoOn && data && (
          <Button appearance={data.conflicts.length || data.related.length ? 'primary' : 'default'} onClick={askRovo}>
            Ask Rovo to check
          </Button>
        )}
        <Button onClick={load} isDisabled={loading}>
          {loading ? 'Checking…' : 'Check again'}
        </Button>
        <Button appearance="subtle" onClick={() => setLogging(true)}>
          Log this issue as a decision
        </Button>
      </Inline>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
