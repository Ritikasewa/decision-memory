/**
 * Confluence `/decision` import, the pure part: find the page ID in a pasted link, turn a decision
 * item into a title, and work out which items were already imported (keyed on page ID + localId).
 */
import type { AdfDecisionItem } from './adf';
import { ValidationError } from './decision';
import type { Decision } from './types';

/** Shown whenever Confluence isn't part of this installation (the optional app wasn't ticked). */
export const CONFLUENCE_NOT_CONNECTED =
  "Confluence isn't connected to Decision Memory on this site. Open the installation link again, " +
  'choose this site, tick Confluence and install.';

/** Confluence isn't connected to this installation. A ValidationError, so every caller relays it as is. */
export class ConfluenceNotConnectedError extends ValidationError {
  constructor() {
    super(CONFLUENCE_NOT_CONNECTED);
    this.name = 'ConfluenceNotConnectedError';
  }
}

/** What a pasted link points at: a page ID, or a short-link code (/wiki/x/<code>) to decode. */
export type PageRef = { pageId: string; tinyCode?: string };

/**
 * Accepts the usual Confluence links, a short link, or a bare page ID:
 *   https://site.atlassian.net/wiki/spaces/ENG/pages/123456/Architecture+meeting
 *   https://site.atlassian.net/wiki/spaces/ENG/pages/edit-v2/123456
 *   https://site.atlassian.net/wiki/pages/viewpage.action?pageId=123456
 *   https://site.atlassian.net/wiki/x/dwAB   (short link: "Copy link" in Confluence)
 */
export function parsePageLink(input: string): PageRef | null {
  const text = String(input ?? '').trim();
  if (/^\d{1,20}$/.test(text)) return { pageId: text };
  const fromQuery = /[?&]pageId=(\d{1,20})/.exec(text);
  if (fromQuery) return { pageId: fromQuery[1] };
  const fromPath = /\/pages\/(?:edit-v2\/|edit\/)?(\d{1,20})(?:[/?#]|$)/.exec(text);
  if (fromPath) return { pageId: fromPath[1] };
  const tiny = /\/x\/([A-Za-z0-9_-]{1,11})(?:[/?#]|$)/.exec(text);
  if (tiny) {
    const pageId = decodeTinyCode(tiny[1]);
    if (pageId) return { pageId, tinyCode: tiny[1] };
  }
  return null;
}

/** The page ID alone (kept for callers that don't care about short links). */
export function parsePageId(input: string): string | null {
  return parsePageLink(input)?.pageId ?? null;
}

/**
 * Confluence short links encode the page ID: its 8 bytes little-endian, base64 with "/" → "-" and
 * "+" → "_", "=" padding and trailing "A"s (zero bits) dropped. So 65655 ↔ "dwAB".
 * The caller still checks the page's own `_links.tinyui` matches, so a wrong decode can't import
 * a different page.
 */
export function decodeTinyCode(code: string): string | null {
  if (!/^[A-Za-z0-9_-]{1,11}$/.test(code)) return null;
  const b64 = `${code.replace(/-/g, '/').replace(/_/g, '+').padEnd(11, 'A')}=`;
  const bytes = Buffer.from(b64, 'base64');
  let id = 0n;
  for (let i = bytes.length - 1; i >= 0; i--) id = (id << 8n) | BigInt(bytes[i]);
  return id > 0n ? id.toString() : null;
}

/** The short-link code for a page ID (the inverse of decodeTinyCode; used in tests and docs). */
export function encodeTinyCode(pageId: string): string {
  let id = BigInt(pageId);
  const bytes = Buffer.alloc(8);
  for (let i = 0; i < 8; i++) {
    bytes[i] = Number(id & 0xffn);
    id >>= 8n;
  }
  return bytes.toString('base64').replace(/=+$/, '').replace(/A+$/, '').replace(/\//g, '-').replace(/\+/g, '_');
}

/** Does the page's own short link (`_links.tinyui`, e.g. "/x/dwAB") match the code that was pasted? */
export function tinyLinkMatches(tinyui: string | undefined, code: string): boolean {
  return typeof tinyui === 'string' && tinyui.split(/[?#]/)[0].endsWith(`/x/${code}`);
}

/**
 * Why reading a page failed. A 401/403/404 can mean the page is missing or hidden, or that
 * Confluence isn't connected at all; a second, harmless request (list one page) tells them apart.
 *   pageStatus: the page request's HTTP status, or null if the request threw
 *   probe: 'ok' (Confluence answered), 'refused' (401/403/404 or threw), 'other' (5xx etc.)
 */
export function classifyPageFailure(
  pageStatus: number | null,
  probe: 'ok' | 'refused' | 'other',
): 'not-connected' | 'not-found' | 'error' {
  if (probe === 'refused') return 'not-connected';
  if (probe === 'ok' && pageStatus !== null && [401, 403, 404].includes(pageStatus)) return 'not-found';
  return 'error';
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
