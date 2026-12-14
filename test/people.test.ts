import { describe, expect, it } from 'vitest';
import { accountIdsFromGraph, pageAri } from '../src/domain/people';

describe('step 8. Teamwork Graph "who to talk to"', () => {
  it('builds the page ARI and refuses malformed ids', () => {
    expect(pageAri('13c6457e-69c5-4ad4-880a-dbdd77ef39f2', '262362')).toBe('ari:cloud:confluence:13c6457e-69c5-4ad4-880a-dbdd77ef39f2:page/262362');
    expect(pageAri('not-a-cloud', '262362')).toBeNull();
    expect(pageAri('13c6457e-69c5-4ad4-880a-dbdd77ef39f2', '26/../x')).toBeNull();
  });

  it('reads people from the graph, skipping the owner, duplicates and non-users', () => {
    const data = {
      confluencePageContributors: {
        edges: [
          { node: { id: 'ari:cloud:identity::user/712020:priya' } },
          { node: { id: 'ari:cloud:identity::user/712020:ravi' } },
          { node: { id: 'ari:cloud:identity::user/712020:ravi' } },
          { node: { id: 'ari:cloud:confluence:x:page/1' } },
          { node: null },
        ],
      },
    };
    expect(accountIdsFromGraph(data, ['712020:priya'])).toEqual(['712020:ravi']);
    expect(accountIdsFromGraph(null)).toEqual([]);
    expect(accountIdsFromGraph({ confluencePageContributors: { edges: 'nope' } })).toEqual([]);
  });
});

import { markdownLink, sourceLink } from '../src/domain/links';

describe('markdown source links for Rovo answers', () => {
  const url = 'https://example.atlassian.net/wiki/spaces/ENG/pages/262362/Architecture+meeting';
  it('builds a clickable link for pages and issues', () => {
    expect(sourceLink({ id: 'D-005', source: { type: 'confluence-page', id: '262362', url, excerpt: '' } })).toBe(
      `[Confluence page where D-005 was decided](${url})`,
    );
    expect(sourceLink({ id: 'D-004', source: { type: 'jira-issue', id: '10003', url: 'https://x.atlassian.net/browse/KAN-3', excerpt: 'KAN-3: Set up MongoDB' } })).toBe(
      '[Jira issue KAN-3](https://x.atlassian.net/browse/KAN-3)',
    );
  });
  it('never produces a broken or unsafe link', () => {
    expect(sourceLink({ id: 'D-001', source: { type: 'manual', id: null, url: null, excerpt: '' } })).toBeNull();
    expect(markdownLink('x', 'javascript:alert(1)')).toBeNull();
    expect(markdownLink('a [b] c', 'https://h/p(1)')).toBe('[a b c](https://h/p%281%29)');
  });
});
