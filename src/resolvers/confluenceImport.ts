/**
 * Ledger tab "Import from Confluence". The page is always re-read on the server as the user;
 * the browser only sends the link and which items (by localId) to import.
 */
import type Resolver from '@forge/resolver';
import { accessLayerForRequest } from '../access';
import { parsePageLink, type PageRef } from '../domain/confluenceImport';
import { ValidationError } from '../domain/decision';
import { fetchPageForImport } from '../integrations/confluence';
import { handle } from './common';

function pageRefFrom(link: unknown): PageRef {
  const ref = parsePageLink(String(link ?? ''));
  if (!ref) {
    throw new ValidationError('Paste a Confluence page link (…/pages/<number>/… or a short link …/wiki/x/…).');
  }
  return ref;
}

function readPage(link: string) {
  const ref = pageRefFrom(link);
  return fetchPageForImport(ref.pageId, link, ref.tinyCode);
}

export function defineConfluenceImport(resolver: Resolver) {
  resolver.define(
    'importPreview',
    handle(async (p: { link: string }, caller) => {
      const page = await readPage(p.link);
      const candidates = await accessLayerForRequest().planPageImport(caller, page.id, page.items);
      return { page: { id: page.id, title: page.title, url: page.url, createdAt: page.createdAt }, candidates };
    }),
  );

  resolver.define(
    'importConfirm',
    handle(async (
      p: { link: string; localIds: string[]; projectKey: string; tags?: string; tagsByLocalId?: Record<string, string> },
      caller,
    ) => {
      const page = await readPage(p.link);
      const wanted = new Set(Array.isArray(p.localIds) ? p.localIds.map(String) : []);
      const items = page.items.filter((i) => i.localId && wanted.has(i.localId));
      if (items.length === 0) throw new ValidationError('Choose at least one decision to import.');
      const result = await accessLayerForRequest().importFromPage(caller, page, items, {
        projectKey: p.projectKey,
        tags: typeof p.tags === 'string' ? p.tags : '',
        tagsByLocalId: sanitizeTagMap(p.tagsByLocalId),
      });
      console.log(
        `imported from page ${page.id}: ${result.created.map((d) => d.id).join(', ') || 'none'}` +
          ` (skipped ${result.skipped.length}, page link ${page.url ? 'stored' : 'missing'})`,
      );
      return { created: result.created.map((d) => ({ id: d.id, title: d.title })), skipped: result.skipped };
    }),
  );
}

/** Only string tag lists keyed by string localIds get through from the browser. */
function sanitizeTagMap(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object') return {};
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(([k, v]) => typeof v === 'string' && k.length <= 100)
      .slice(0, 50) as [string, string][],
  );
}
