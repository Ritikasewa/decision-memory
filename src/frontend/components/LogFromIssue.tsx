/**
 * "Log this issue as a decision": the shared form, pre-filled from the current Jira issue.
 * The source is always the issue itself (the backend takes it from the Forge context).
 */
import { useEffect, useState } from 'react';
import { SectionMessage, Spinner, Stack, Text, useProductContext } from '@forge/react';
import type { Decision } from '../../domain/types';
import { call, DecisionForm, ErrorBox } from './common';

interface IssueForLogging {
  issueKey: string;
  summary: string;
  description: string;
  projectKey: string;
  labels: string[];
  projects: { key: string; name: string }[];
}

export function LogFromIssue({ onSaved }: { onSaved?: (d: Decision) => void }) {
  const context = useProductContext();
  const [issue, setIssue] = useState<IssueForLogging | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<Decision | null>(null);

  useEffect(() => {
    call<IssueForLogging>('issueForLogging').then((res) => (res.ok ? setIssue(res.data) : setError(res.error)));
  }, []);

  if (error) return <ErrorBox error={error} />;
  if (!issue) return <Spinner label="Loading issue" />;
  if (saved) {
    return (
      <SectionMessage appearance="success" title={`Saved as ${saved.id}`}>
        <Text>
          {saved.status === 'active'
            ? `It is active now and links back to ${issue.issueKey}.`
            : 'It is pending until the owner (or a Jira admin) approves it.'}
        </Text>
      </SectionMessage>
    );
  }

  // Prefill the decision text from the description (first ~1000 characters), else the summary.
  const description = issue.description.trim();
  const statement = description
    ? description.length > 1000 ? `${description.slice(0, 1000).trimEnd()}…` : description
    : issue.summary;
  const projects = issue.projects.length ? issue.projects : [{ key: issue.projectKey, name: issue.projectKey }];
  return (
    <Stack space="space.100">
      <Text>
        Record the decision this issue represents. We filled it in from {issue.issueKey}: edit it so it says
        what was decided. It will link back to {issue.issueKey}.
      </Text>
      <DecisionForm
        projects={projects}
        initial={{ title: issue.summary, statement, projectKey: issue.projectKey, tags: issue.labels }}
        submitLabel="Log decision"
        hideSourceLink
        onSupersede={async (supersedeId, draft) => {
          const issueUrl = context?.siteUrl ? `${context.siteUrl}/browse/${issue.issueKey}` : undefined;
          const res = await call<Decision>('logFromIssue', { draft, issueUrl, supersedeId });
          if (!res.ok) return res.error;
          setSaved(res.data);
          onSaved?.(res.data);
          return null;
        }}
        onSubmit={async (draft) => {
          const issueUrl = context?.siteUrl ? `${context.siteUrl}/browse/${issue.issueKey}` : undefined;
          const res = await call<Decision>('logFromIssue', { draft, issueUrl });
          if (!res.ok) return res.error;
          setSaved(res.data);
          onSaved?.(res.data);
          return null;
        }}
      />
    </Stack>
  );
}
