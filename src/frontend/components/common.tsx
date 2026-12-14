/**
 * Pieces shared by the ledger page, the issue guardrail panel and the issue action.
 */
import { useState } from 'react';
import {
  Button,
  Checkbox,
  DatePicker,
  ErrorMessage,
  HelperMessage,
  Inline,
  Label,
  RequiredAsterisk,
  Lozenge,
  SectionMessage,
  SectionMessageAction,
  Select,
  Stack,
  Text,
  TextArea,
  Textfield,
  UserPicker,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import type { Decision, DecisionDraft, DecisionStatus } from '../../domain/types';
import { RelatedDecisions, useRelatedDecisions } from './RelatedDecisions';

export type Result<T> = { ok: true; data: T } | { ok: false; error: string };

export async function call<T>(name: string, payload: Record<string, unknown> = {}): Promise<Result<T>> {
  try {
    return (await invoke(name, payload)) as Result<T>;
  } catch {
    return { ok: false, error: 'Could not reach the app. Please reload the page.' };
  }
}

export const STATUS_APPEARANCE: Record<DecisionStatus, 'success' | 'moved' | 'default' | 'removed'> = {
  active: 'success',
  pending: 'moved',
  superseded: 'default',
  rejected: 'removed',
  withdrawn: 'removed',
};

export const StatusLozenge = ({ status }: { status: DecisionStatus }) => (
  <Lozenge appearance={STATUS_APPEARANCE[status]}>{status}</Lozenge>
);

/** An error message, with a "Try again" button when the action can be retried. */
export const ErrorBox = ({ error, onRetry }: { error: string | null; onRetry?: () => void }) =>
  error ? (
    <SectionMessage appearance="error" actions={onRetry ? [<SectionMessageAction onClick={onRetry}>Try again</SectionMessageAction>] : undefined}>
      <Text>{error}</Text>
    </SectionMessage>
  ) : null;

// ---------- decision form (log, supersede, edit) ----------

export interface FormProps {
  projects: { key: string; name: string }[];
  initial?: Partial<Decision>;
  submitLabel: string;
  onSubmit: (draft: DecisionDraft) => Promise<string | null>; // returns an error message or null
  hideSourceLink?: boolean; // the source is already known (e.g. the Jira issue)
  wordingOnly?: boolean; // "Edit": only title, decision, why and tags can change
  onCancel?: () => void;
  /** Check the draft against existing active decisions while typing (off for wording edits). */
  checkRelated?: boolean;
  excludeIds?: string[]; // e.g. the decision being superseded
  onOpenDecision?: (id: string) => void;
  /** Offered when the draft may contradict a decision: save it as superseding that one. */
  onSupersede?: (oldId: string, draft: DecisionDraft) => Promise<string | null>;
}

/**
 * One form for logging, superseding and editing. The submit button is never silently disabled:
 * missing required fields are reported inline when the user clicks it.
 */
export function DecisionForm({
  projects,
  initial,
  submitLabel,
  onSubmit,
  hideSourceLink,
  wordingOnly,
  onCancel,
  checkRelated = true,
  excludeIds = [],
  onOpenDecision,
  onSupersede,
}: FormProps) {
  const [title, setTitle] = useState(initial?.title ?? '');
  const [statement, setStatement] = useState(initial?.statement ?? '');
  const [rationale, setRationale] = useState(initial?.rationale ?? '');
  const [owner, setOwner] = useState<string | null>(initial?.owner ?? null);
  const [decidedAt, setDecidedAt] = useState(initial?.decidedAt ?? new Date().toISOString().slice(0, 10));
  const [tags, setTags] = useState((initial?.tags ?? []).join(', '));
  const [projectKey, setProjectKey] = useState(initial?.projectKey ?? projects[0]?.key ?? '');
  const [sourceUrl, setSourceUrl] = useState(initial?.source?.url ?? '');
  const [restricted, setRestricted] = useState(initial?.restricted ?? false);
  const [busy, setBusy] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const projectOptions = projects.map((p) => ({ label: `${p.name} (${p.key})`, value: p.key }));
  const missing = {
    title: !title.trim(),
    statement: !statement.trim(),
    project: !wordingOnly && !projectKey,
  };

  const draft = (): DecisionDraft => ({
    title,
    statement,
    rationale,
    owner,
    decidedAt,
    tags,
    projectKey,
    restricted,
    source: sourceUrl ? { type: 'manual', url: sourceUrl.trim() } : undefined,
  });
  const related = useRelatedDecisions({ title, statement, rationale, tags, projectKey }, excludeIds, checkRelated && !wordingOnly);
  const hasDuplicate = related.some((r) => r.relation === 'duplicate');

  const run = async (save: () => Promise<string | null>) => {
    if (missing.title || missing.statement || missing.project) {
      setShowErrors(true);
      return;
    }
    setBusy(true);
    setError(null);
    const message = await save();
    setBusy(false);
    setError(message);
  };
  const submit = () => run(() => onSubmit(draft()));

  return (
    <Stack space="space.150">
      <Stack space="space.050">
        <Label labelFor="dm-title">
          Title
          <RequiredAsterisk />
        </Label>
        <Textfield
          id="dm-title"
          value={title}
          isInvalid={showErrors && missing.title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="e.g. Use PostgreSQL for payment services"
        />
        {showErrors && missing.title && <ErrorMessage>Add a short title.</ErrorMessage>}
      </Stack>
      <Stack space="space.050">
        <Label labelFor="dm-statement">
          Decision
          <RequiredAsterisk />
        </Label>
        <TextArea
          id="dm-statement"
          value={statement}
          isInvalid={showErrors && missing.statement}
          onChange={(e) => setStatement(e.target.value)}
          placeholder="e.g. We use PostgreSQL, not MongoDB, for all payment services."
        />
        {showErrors && missing.statement ? (
          <ErrorMessage>Write what was decided, in one or two sentences.</ErrorMessage>
        ) : (
          <HelperMessage>What exactly did we decide? This is what the guardrail compares issues against.</HelperMessage>
        )}
      </Stack>
      <Stack space="space.050">
        <Label labelFor="dm-rationale">Why</Label>
        <TextArea
          id="dm-rationale"
          value={rationale}
          onChange={(e) => setRationale(e.target.value)}
          placeholder="e.g. We need multi-document transactions; MongoDB was considered and rejected."
        />
      </Stack>
      {!wordingOnly && (
        <UserPicker
          label="Owner"
          description="Who can approve, edit or supersede it. Leave blank to own it yourself."
          name="owner"
          defaultValue={owner ?? undefined}
          onChange={(user) => setOwner((user as { id?: string } | null)?.id ?? null)}
        />
      )}
      {!wordingOnly && (
        <Inline space="space.200" shouldWrap>
          <Stack space="space.050">
            <Label labelFor="dm-date">Decided on</Label>
            <DatePicker id="dm-date" value={decidedAt} onChange={(v) => setDecidedAt(v)} />
          </Stack>
          <Stack space="space.050">
            <Label labelFor="dm-project">
              Jira project
              <RequiredAsterisk />
            </Label>
            <Select
              id="dm-project"
              options={projectOptions}
              isInvalid={showErrors && missing.project}
              value={projectOptions.find((o) => o.value === projectKey)}
              onChange={(o: { value: string }) => setProjectKey(o.value)}
            />
            {showErrors && missing.project ? (
              <ErrorMessage>Choose a project.</ErrorMessage>
            ) : (
              <HelperMessage>Only people who can see this project can see the decision.</HelperMessage>
            )}
          </Stack>
        </Inline>
      )}
      <Stack space="space.050">
        <Label labelFor="dm-tags">Tags</Label>
        <Textfield id="dm-tags" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="e.g. payments, database" />
        <HelperMessage>Comma separated. A tag that equals an issue label or component counts as a strong match.</HelperMessage>
      </Stack>
      {!hideSourceLink && !wordingOnly && (
        <Stack space="space.050">
          <Label labelFor="dm-source">Link to where it was decided</Label>
          <Textfield id="dm-source" value={sourceUrl} onChange={(e) => setSourceUrl(e.target.value)} placeholder="e.g. https://…/wiki/spaces/ENG/pages/…" />
        </Stack>
      )}
      {!wordingOnly && (
        <Checkbox
          isChecked={restricted}
          onChange={() => setRestricted(!restricted)}
          label="Restricted: never show this decision to AI assistants (Rovo, MCP)"
        />
      )}
      {showErrors && (missing.title || missing.statement || missing.project) && (
        <Text color="color.text.danger">Fill in the fields marked above, then try again.</Text>
      )}
      <RelatedDecisions
        related={related}
        draft={{ title, statement }}
        onOpen={onOpenDecision}
        onSupersede={onSupersede ? (id) => run(() => onSupersede(id, draft())) : undefined}
      />
      <ErrorBox error={error} />
      <Inline space="space.100">
        <Button appearance="primary" onClick={submit} isDisabled={busy}>
          {busy ? 'Saving…' : hasDuplicate ? `${submitLabel} anyway` : submitLabel}
        </Button>
        {onCancel && (
          <Button appearance="subtle" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </Inline>
    </Stack>
  );
}
