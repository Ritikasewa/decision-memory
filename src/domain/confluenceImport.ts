/**
 * Confluence `/decision` import, the pure part: find the page ID in a pasted link, turn a decision
 * item into a title, and work out which items were already imported (keyed on page ID + localId).
 */
import type { AdfDecisionItem } from './adf';
import type { Decision } from './types';

/**
 * Accepts the usual Confluence links, or a bare page ID:
 *   https://site.atlassian.net/wiki/spaces/ENG/pages/123456/Architecture+meeting
 *   https://site.atlassian.net/wiki/spaces/ENG/pages/edit-v2/123456
 *   https://site.atlassian.net/wiki/pages/viewpage.action?pageId=123456
 * Short links (/wiki/x/AbC) can't be resolved without another call, so they're refused with a hint.
 */
export function parsePageId(input: string): string | null {
  const text = String(input ?? '').trim();
  if (/^\d{1,20}$/.test(text)) return text;
  const fromQuery = /[?&]pageId=(\d{1,20})/.exec(text);
  if (fromQuery) return fromQuery[1];
  const fromPath = /\/pages\/(?:edit-v2\/|edit\/)?(\d{1,20})(?:[/?#]|$)/.exec(text);
  return fromPath ? fromPath[1] : null;
}

/**
 * The page's web link. Normally `_links.base` + `_links.webui` from Confluence; if those are
 * missing, fall back to the site of the link the user pasted (only an https Atlassian URL).
 */
export function pageUrl(links: { base?: string; webui?: string } | undefined, pageId: string, pastedLink?: string): string | null {
  if (links?.base?.startsWith('https://') && links.webui) return `${links.base}${links.webui}`;
  const site = /^(https:\/\/[a-z0-9-]+\.atlassian\.net)\/wiki\//i.exec(pastedLink ?? '')?.[1];
  return site ? `${site}/wiki/pages/viewpage.action?pageId=${pageId}` : null;
}

/** A short title from the decision text: the first sentence, at most 80 characters. */
export function titleFromText(text: string): string {
  const firstLine = text.split('\n')[0].trim();
  const sentence = /^(.+?[.!?])(\s|$)/.exec(firstLine)?.[1] ?? firstLine;
  const t = sentence.replace(/[.!?]$/, '');
  return t.length > 80 ? `${t.slice(0, 77).trimEnd()}…` : t;
}

export interface ImportCandidate extends AdfDecisionItem {
  title: string;
  alreadyImportedAs: string | null; // e.g. "D-004"
}

/** Marks items already in the ledger, so they're shown but not imported twice. */
export function planImport(pageId: string, items: AdfDecisionItem[], existing: Decision[]): ImportCandidate[] {
  const imported = new Map<string, string>();
  for (const d of existing) {
    if (d.source.type === 'confluence-page' && d.source.id === pageId && d.source.localId) {
      imported.set(d.source.localId, d.id);
    }
  }
  return items.map((item) => ({
    ...item,
    title: titleFromText(item.text),
    alreadyImportedAs: item.localId ? (imported.get(item.localId) ?? null) : null,
  }));
}
