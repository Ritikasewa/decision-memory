/**
 * Ledger tab "Import from Confluence": paste a page link, see the page's /decision items,
 * tick the ones to import, choose the project, import. Imported decisions are active and
 * link back to the page; items already in the ledger are shown but can't be imported twice.
 */
import { useState } from 'react';
import {
  Box,
  Button,
  Checkbox,
  EmptyState,
  HelperMessage,
  Inline,
  Label,
  Link,
  Lozenge,
  SectionMessage,
  Select,
  Stack,
  Strong,
  Text,
  Textfield,
} from '@forge/react';
import { call, ErrorBox } from './common';

interface Candidate {
  localId: string;
  state: string;
  text: string;
  title: string;
  alreadyImportedAs: string | null;
}

interface Preview {
  page: { id: string; title: string; url: string | null; createdAt: string };
  candidates: Candidate[];
}

interface ImportResult {
  created: { id: string; title: string }[];
  skipped: string[];
}

export function ImportTab({ projects, onImported }: { projects: { key: string; name: string }[]; onImported: () => void }) {
  const [link, setLink] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [projectKey, setProjectKey] = useState(projects[0]?.key ?? '');
  const [tags, setTags] = useState(''); // optional, added to every imported decision
  const [itemTags, setItemTags] = useState<Record<string, string>>({}); // per decision, by localId
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);

  const projectOptions = projects.map((p) => ({ label: `${p.name} (${p.key})`, value: p.key }));

  const find = async () => {
    if (!link.trim()) return setError('Paste a Confluence page link first.');
    setBusy(true);
    setError(null);
    setResult(null);
    const res = await call<Preview>('importPreview', { link });
    setBusy(false);
    if (!res.ok) {
      setPreview(null);
      return setError(res.error);
    }
    setPreview(res.data);
    setChosen(new Set(res.data.candidates.filter((c) => !c.alreadyImportedAs && c.localId).map((c) => c.localId)));
    setItemTags({});
  };

  const toggle = (localId: string) => {
    const next = new Set(chosen);
    if (next.has(localId)) next.delete(localId);
    else next.add(localId);
    setChosen(next);
  };

  const doImport = async () => {
    if (chosen.size === 0) return setError('Tick at least one decision to import.');
    if (!projectKey) return setError('Choose the Jira project these decisions belong to.');
    setBusy(true);
    setError(null);
    const res = await call<ImportResult>('importConfirm', { link, localIds: [...chosen], projectKey, tags, tagsByLocalId: itemTags });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    setResult(res.data);
    setPreview(null);
    setLink('');
    onImported();
  };

  const importable = preview ? preview.candidates.filter((c) => !c.alreadyImportedAs && c.localId) : [];

  if (projects.length === 0) {
    return <EmptyState header="No Jira projects" description="You need access to at least one Jira project to import decisions." />;
  }

  return (
    <Stack space="space.200">
      <Text>
        In Confluence, mark decisions in meeting notes with <Strong>/decision</Strong>. Paste the page link here to
        add them to the ledger.
      </Text>
      {result && (
        <SectionMessage appearance="success" title={`Imported ${result.created.length} decision${result.created.length === 1 ? '' : 's'}`}>
          <Stack space="space.050">
            {result.created.map((d) => (
              <Text key={d.id}>
                {d.id}: {d.title}
              </Text>
            ))}
            {result.skipped.length > 0 && <Text>Skipped {result.skipped.length} already imported.</Text>}
          </Stack>
        </SectionMessage>
      )}
      <Stack space="space.050">
        <Label labelFor="dm-page-link">Confluence page link</Label>
        <Inline space="space.100" alignBlock="start">
          <Textfield
            id="dm-page-link"
            value={link}
            onChange={(e) => setLink(e.target.value)}
            placeholder="e.g. https://…/wiki/spaces/ENG/pages/123456/Architecture+meeting"
          />
          <Button onClick={find} isDisabled={busy}>
            {busy && !preview ? 'Reading page…' : 'Find decisions'}
          </Button>
        </Inline>
        <HelperMessage>Full page links and short links (…/wiki/x/…) both work. We read the page as you, so you can only import pages you can open.</HelperMessage>
      </Stack>
      <ErrorBox error={error} />

      {preview && preview.candidates.length === 0 && (
        <EmptyState
          header="No /decision items on this page"
          description={`"${preview.page.title}" has no decisions marked yet. In Confluence, type /decision on the page to mark one, then try again.`}
        />
      )}

      {preview && preview.candidates.length > 0 && (
        <Stack space="space.150">
          <Text>
            Found {preview.candidates.length} decision{preview.candidates.length === 1 ? '' : 's'} on{' '}
            {preview.page.url ? (
              <Link href={preview.page.url} openNewTab>
                {preview.page.title}
              </Link>
            ) : (
              preview.page.title
            )}{' '}
            (created {preview.page.createdAt.slice(0, 10)}, used as the decision date):
          </Text>
          <Stack space="space.150">
            {preview.candidates.map((c) =>
              c.alreadyImportedAs ? (
                <Inline key={c.localId} space="space.100" alignBlock="center">
                  <Lozenge>{c.alreadyImportedAs === 'another project' ? 'already imported' : `already ${c.alreadyImportedAs}`}</Lozenge>
                  <Text>{c.text}</Text>
                </Inline>
              ) : (
                <Stack key={c.localId} space="space.050">
                  <Checkbox isChecked={chosen.has(c.localId)} onChange={() => toggle(c.localId)} label={c.text} />
                  {chosen.has(c.localId) && (
                    <Box paddingInlineStart="space.300">
                      <Textfield
                        aria-label={`Tags for: ${c.title}`}
                        isCompact
                        value={itemTags[c.localId] ?? ''}
                        onChange={(e) => setItemTags({ ...itemTags, [c.localId]: e.target.value })}
                        placeholder="Tags for this decision, e.g. payments, database"
                      />
                    </Box>
                  )}
                </Stack>
              ),
            )}
          </Stack>
          {importable.length === 0 ? (
            <SectionMessage appearance="information" title="Nothing new to import">
              <Text>All decisions on this page are already in the ledger.</Text>
            </SectionMessage>
          ) : (
            <Stack space="space.150">
              <Inline space="space.200" shouldWrap>
                <Stack space="space.050">
                  <Label labelFor="dm-import-project">Jira project</Label>
                  <Select
                    id="dm-import-project"
                    options={projectOptions}
                    value={projectOptions.find((o) => o.value === projectKey)}
                    onChange={(o: { value: string }) => setProjectKey(o.value)}
                  />
                  <HelperMessage>Only people who can see this project (and the page) will see them.</HelperMessage>
                </Stack>
                <Stack space="space.050">
                  <Label labelFor="dm-import-tags">Tags for every decision (optional)</Label>
                  <Textfield id="dm-import-tags" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="e.g. architecture-meeting" />
                  <HelperMessage>Added on top of each decision's own tags.</HelperMessage>
                </Stack>
              </Inline>
              <Inline>
                <Button appearance="primary" onClick={doImport} isDisabled={busy}>
                  {busy ? 'Importing…' : `Import ${chosen.size} decision${chosen.size === 1 ? '' : 's'}`}
                </Button>
              </Inline>
            </Stack>
          )}
        </Stack>
      )}
    </Stack>
  );
}
