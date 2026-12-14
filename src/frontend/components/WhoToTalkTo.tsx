/**
 * "Who to talk to": the decision owner, plus the people who worked on the Confluence page where it
 * was decided, from Teamwork Graph. Runs in the browser as the viewing user (the graph can't be
 * queried as the app), so it only shows people that user could find anyway.
 * If the graph returns nothing or fails, only the owner is shown.
 */
import { useEffect, useState } from 'react';
import { Inline, Stack, Strong, Text, User, useProductContext } from '@forge/react';
import { requestTeamworkGraph } from '@forge/bridge';
import { accountIdsFromGraph, PAGE_CONTRIBUTORS_QUERY, pageAri } from '../../domain/people';

interface Props {
  owner: string | null;
  sourceType: string;
  sourceId: string | null;
}

export function useContributors(owner: string | null, sourceType: string, sourceId: string | null) {
  const context = useProductContext();
  const [people, setPeople] = useState<string[]>([]);
  const cloudId = context?.cloudId;
  useEffect(() => {
    const ari = sourceType === 'confluence-page' && sourceId && cloudId ? pageAri(cloudId, sourceId) : null;
    if (!ari) return;
    let cancelled = false;
    requestTeamworkGraph(PAGE_CONTRIBUTORS_QUERY, { id: ari })
      .then(({ data, errors }) => {
        if (errors?.length) console.warn('Teamwork Graph:', errors.map((e) => String(e.message ?? '')).join('; '));
        if (!cancelled) setPeople(accountIdsFromGraph(data)); // owner included: they may have written the page
      })
      .catch((err) => console.warn('Teamwork Graph unavailable', String(err)));
    return () => {
      cancelled = true;
    };
  }, [cloudId, owner, sourceType, sourceId]);
  return people;
}

export function WhoToTalkTo({ owner, sourceType, sourceId }: Props) {
  const contributors = useContributors(owner, sourceType, sourceId);
  if (!owner && contributors.length === 0) return null;
  return (
    <Stack space="space.050">
      <Text>
        <Strong>Who to talk to</Strong>
      </Text>
      {owner && (
        <Inline space="space.100" alignBlock="center">
          <User accountId={owner} />
          <Text>decision owner</Text>
        </Inline>
      )}
      {contributors.length > 0 && (
        <Stack space="space.050">
          <Text>Worked on the page where it was decided (Teamwork Graph):</Text>
          <Inline space="space.100" shouldWrap>
            {contributors.map((id) => (
              <User key={id} accountId={id} />
            ))}
          </Inline>
        </Stack>
      )}
    </Stack>
  );
}
