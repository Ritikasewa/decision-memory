/**
 * "Who to talk to" about a decision, from Atlassian's Teamwork Graph (read-only, Preview).
 *
 * The frontend asks the graph, as the viewing user, which people worked on the Confluence page where
 * the decision was made (curated query `confluencePageContributors`). Results are already filtered to
 * what that user may see. This file holds the pure parts: the query, the page ARI and the parsing.
 */

/** Only `id` is selected: every graph node has it, and for people it is the user ARI. */
export const PAGE_CONTRIBUTORS_QUERY = `query DecisionMemoryPageContributors($id: ID!) {
  confluencePageContributors(id: $id, first: 10) {
    edges {
      node {
        id
      }
    }
  }
}`;

/** ARI of a Confluence page, the id format Teamwork Graph expects. */
export function pageAri(cloudId: string, pageId: string): string | null {
  if (!/^[0-9a-f-]{36}$/i.test(cloudId) || !/^\d+$/.test(pageId)) return null;
  return `ari:cloud:confluence:${cloudId}:page/${pageId}`;
}

const USER_ARI = /^ari:cloud:identity::user\/([A-Za-z0-9:_-]+)$/;

/** Account IDs of the people in a graph response, without duplicates and without `exclude`. */
export function accountIdsFromGraph(data: unknown, exclude: (string | null | undefined)[] = [], max = 5): string[] {
  const edges = (data as { confluencePageContributors?: { edges?: unknown[] } } | null)?.confluencePageContributors?.edges;
  if (!Array.isArray(edges)) return [];
  const skip = new Set(exclude.filter(Boolean));
  const ids: string[] = [];
  for (const edge of edges) {
    const id = (edge as { node?: { id?: unknown } })?.node?.id;
    const m = typeof id === 'string' ? USER_ARI.exec(id) : null;
    if (m && !skip.has(m[1]) && !ids.includes(m[1])) ids.push(m[1]);
    if (ids.length >= max) break;
  }
  return ids;
}
