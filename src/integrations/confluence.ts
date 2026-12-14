/**
 * Reads a Confluence page from Jira-side code (spike A), always *as the user*: Confluence then
 * refuses pages the user can't see, so the import can never leak a page they couldn't open.
 */
import { asUser, route } from '@forge/api';
import { adfToText, extractDecisionItems, type AdfDecisionItem } from '../domain/adf';
import { pageUrl } from '../domain/confluenceImport';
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
  _links?: { webui?: string; base?: string };
}

export async function fetchPageForImport(pageId: string, pastedLink?: string): Promise<PageForImport> {
  const res = await asUser().requestConfluence(route`/wiki/api/v2/pages/${pageId}?body-format=atlas_doc_format`);
  if (res.status === 404 || res.status === 403) {
    throw new ValidationError("That page doesn't exist, or you don't have permission to view it.");
  }
  if (!res.ok) throw new Error(`Confluence returned ${res.status} for page ${pageId}`);
  const page = (await res.json()) as PageResponse;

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
