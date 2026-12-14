/**
 * "Does this new decision clash with what we already decided?" Shown in the decision forms (live,
 * while typing) and on pending proposals before approval.
 *
 * The check is plain code (shared words, tags, and terms a decision explicitly rules out), so it
 * labels decisions as duplicate / possible contradiction / related, never as "agrees". For a
 * verdict, the person can ask the Rovo agent. Nothing is ever rejected or superseded automatically.
 */
import { useEffect, useState } from 'react';
import { Box, Button, Inline, SectionMessage, Stack, Strong, Text } from '@forge/react';
import { rovo } from '@forge/bridge';
import type { DecisionDraft } from '../../domain/types';
import { call } from './common';

export interface RelatedDecision {
  id: string;
  title: string;
  statement: string;
  decidedAt: string;
  relation: 'duplicate' | 'possible-contradiction' | 'related';
  why: string;
}

const AGENT = { type: 'forge' as const, agentKey: 'decision-memory', agentName: 'Decision Memory' };

/** Re-checks the draft 700 ms after the user stops typing. */
export function useRelatedDecisions(draft: Partial<DecisionDraft>, excludeIds: string[] = [], enabled = true) {
  const [related, setRelated] = useState<RelatedDecision[]>([]);
  const key = JSON.stringify([draft.title, draft.statement, draft.rationale, draft.tags, draft.projectKey, excludeIds]);
  useEffect(() => {
    const longEnough = `${draft.title ?? ''} ${draft.statement ?? ''}`.trim().length >= 12;
    if (!enabled || !longEnough) {
      setRelated([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      const res = await call<RelatedDecision[]>('checkDraft', { draft, excludeIds });
      if (!cancelled && res.ok) setRelated(res.data);
    }, 700);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [key, enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  return related;
}

export function useRovoEnabled() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    rovo.isEnabled().then(setOn).catch(() => setOn(false));
  }, []);
  return on;
}

interface Props {
  related: RelatedDecision[];
  draft: Partial<DecisionDraft>;
  onOpen?: (id: string) => void;
  onSupersede?: (id: string) => void; // offered for possible contradictions
}

export function RelatedDecisions({ related, draft, onOpen, onSupersede }: Props) {
  const rovoOn = useRovoEnabled();
  if (related.length === 0) return null;

  const askRovo = () => {
    const list = related.map((r) => r.id).join(', ');
    rovo
      .open({
        ...AGENT,
        prompt:
          `I'm about to record this decision: "${draft.title}: ${draft.statement}". ` +
          `Compare it with our recorded decisions ${list}. For each, say duplicate, contradiction or compatible, with a one-line reason.`,
      })
      .catch(() => undefined);
  };

  const duplicates = related.filter((r) => r.relation === 'duplicate');
  const contradictions = related.filter((r) => r.relation === 'possible-contradiction');
  const others = related.filter((r) => r.relation === 'related');

  return (
    <Stack space="space.100">
      {duplicates.map((r) => (
        <SectionMessage key={r.id} appearance="warning" title={`Already recorded as ${r.id}?`}>
          <Stack space="space.050">
            <Text>
              <Strong>{r.title}</Strong>: “{r.statement}”
            </Text>
            <Text>{r.why}. Open it instead of recording it twice?</Text>
            {onOpen && (
              <Inline>
                <Button onClick={() => onOpen(r.id)}>Open {r.id}</Button>
              </Inline>
            )}
          </Stack>
        </SectionMessage>
      ))}
      {contradictions.map((r) => (
        <SectionMessage key={r.id} appearance="warning" title={`May contradict ${r.id}`}>
          <Stack space="space.050">
            <Text>
              <Strong>{r.title}</Strong>: “{r.statement}” (decided {r.decidedAt})
            </Text>
            <Text>Why: {r.why}. If the team changed its mind, record this as replacing {r.id}.</Text>
            <Inline space="space.100">
              {onSupersede && <Button onClick={() => onSupersede(r.id)}>Save as superseding {r.id}</Button>}
              {onOpen && (
                <Button appearance="subtle" onClick={() => onOpen(r.id)}>
                  Open {r.id}
                </Button>
              )}
            </Inline>
          </Stack>
        </SectionMessage>
      ))}
      {others.length > 0 && (
        <Box padding="space.100" backgroundColor="color.background.neutral.subtle">
          <Stack space="space.050">
            <Text>
              <Strong>Related decisions (not yet checked)</Strong>
            </Text>
            {others.map((r) => (
              <Text key={r.id}>
                {r.id}: {r.title} · {r.why}
              </Text>
            ))}
          </Stack>
        </Box>
      )}
      {rovoOn && (
        <Inline>
          <Button appearance="subtle" onClick={askRovo}>
            Ask Rovo to compare
          </Button>
        </Inline>
      )}
    </Stack>
  );
}
