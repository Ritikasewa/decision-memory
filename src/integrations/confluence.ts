/**
 * Reads a Confluence page from Jira-side code (spike A), always *as the user*: Confluence then
 * refuses pages the user can't see, so the import can never leak a page they couldn't open.
 */
import { asUser, route } from '@forge/api';
import { adfToText, extractDecisionItems, type AdfDecisionItem } from '../domain/adf';
import { classifyPageFailure, ConfluenceNotConnectedError, pageUrl, tinyLinkMatches } from '../domain/confluenceImport';
import { ValidationError } from '../domain/decision';

export interface PageForImport {
  id: string;
  title: string;
  url: string | null;
  createdAt: string;
  items: AdfDecisionItem[];
  text: string; // plain text of the whole page (for the Rovo agent)
}

interface PageResponse {
  id: string;
  title: string;
  createdAt?: string;
  body?: { atlas_doc_format?: { value?: string } };
  _links?: { webui?: string; base?: string; tinyui?: string };
}

/**
 * Reads one page as the user. `tinyCode` is set when the user pasted a short link: the page's own
 * short link must then match it, so a decoding mistake can never import a different page.
 */
export async function fetchPageForImport(pageId: string, pastedLink?: string, tinyCode?: string): Promise<PageForImport> {
  let res: Awaited<ReturnType<ReturnType<typeof asUser>['requestConfluence']>> | null = null;
  try {
    res = await asUser().requestConfluence(route`/wiki/api/v2/pages/${pageId}?body-format=atlas_doc_format`);
  } catch (err) {
    console.warn('Confluence page request failed', String(err));
  }
  if (!res || [401, 403, 404].includes(res.status)) {
    const why = classifyPageFailure(res ? res.status : null, await probeConfluence());
    if (why === 'not-connected') throw new ConfluenceNotConnectedError();
    if (why === 'not-found') throw new ValidationError("That page doesn't exist, or you don't have permission to view it.");
    throw new Error(`Confluence returned ${res ? res.status : 'no response'} for page ${pageId}`);
  }
  if (!res.ok) throw new Error(`Confluence returned ${res.status} for page ${pageId}`);
  const page = (await res.json()) as PageResponse;

  if (tinyCode && !tinyLinkMatches(page._links?.tinyui, tinyCode)) {
    console.warn(`short link /x/${tinyCode} did not match page ${pageId} (${page._links?.tinyui ?? 'no tinyui'})`);
    throw new ValidationError("Couldn't open that short link. Paste the page's full link (with /pages/<number>/) instead.");
  }

  let doc: unknown = null;
  try {
    doc = JSON.parse(page.body?.atlas_doc_format?.value ?? 'null');
  } catch {
    doc = null;
  }
  return {
    id: String(page.id),
    title: page.title ?? 'Untitled page',
    url: pageUrl(page._links, String(page.id), pastedLink),
    createdAt: page.createdAt ?? new Date().toISOString(),
    items: extractDecisionItems(doc).slice(0, 50),
    text: doc ? adfToText(doc) : '',
  };
}

/**
 * Is Confluence part of this installation? Lists at most one page as the user: Confluence answers
 * 200 even when the user can see no pages, and refuses (or the call throws) when it isn't connected.
 */
async function probeConfluence(): Promise<'ok' | 'refused' | 'other'> {
  try {
    const res = await asUser().requestConfluence(route`/wiki/api/v2/pages?limit=1`);
    if (res.ok) return 'ok';
    console.warn(`Confluence probe returned ${res.status}`);
    return [401, 403, 404].includes(res.status) ? 'refused' : 'other';
  } catch (err) {
    console.warn('Confluence probe failed', String(err));
    return 'refused';
  }
}
