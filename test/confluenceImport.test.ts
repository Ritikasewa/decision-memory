import { describe, expect, it } from 'vitest';
import { pageUrl, parsePageId, planImport, titleFromText } from '../src/domain/confluenceImport';
import { buildDecision } from '../src/domain/decision';

describe('parsePageId', () => {
  it('reads the usual link shapes and bare IDs', () => {
    expect(parsePageId('https://x.atlassian.net/wiki/spaces/ENG/pages/123456/Architecture+meeting')).toBe('123456');
    expect(parsePageId('https://x.atlassian.net/wiki/spaces/ENG/pages/123456')).toBe('123456');
    expect(parsePageId('https://x.atlassian.net/wiki/spaces/ENG/pages/edit-v2/123456')).toBe('123456');
    expect(parsePageId('https://x.atlassian.net/wiki/pages/viewpage.action?pageId=987')).toBe('987');
    expect(parsePageId(' 42 ')).toBe('42');
  });
  it('refuses short links and junk', () => {
    expect(parsePageId('https://x.atlassian.net/wiki/x/AbCd')).toBeNull();
    expect(parsePageId('hello')).toBeNull();
  });
});

describe('titleFromText', () => {
  it('uses the first sentence, trimmed to 80 characters', () => {
    expect(titleFromText('Use PostgreSQL, not MongoDB, for payment services. Revisit in Q3.')).toBe(
      'Use PostgreSQL, not MongoDB, for payment services',
    );
    expect(titleFromText('x'.repeat(100))).toHaveLength(78);
  });
});

describe('planImport', () => {
  it('marks items already imported from the same page', () => {
    const existing = buildDecision({
      id: 'D-004',
      draft: {
        title: 't',
        statement: 's',
        projectKey: 'PAY',
        source: { type: 'confluence-page', id: '123', localId: 'abc', url: 'https://x/wiki/p/123' },
      },
      status: 'active',
      createdBy: 'acc-priya',
      createdVia: 'import',
      now: 0,
    });
    const plan = planImport(
      '123',
      [
        { localId: 'abc', state: 'DECIDED', text: 'Use PostgreSQL.' },
        { localId: 'def', state: 'DECIDED', text: 'Weekly on-call.' },
      ],
      [existing],
    );
    expect(plan.map((p) => p.alreadyImportedAs)).toEqual(['D-004', null]);
    expect(planImport('999', [{ localId: 'abc', state: 'DECIDED', text: 'x' }], [existing])[0].alreadyImportedAs).toBeNull();
  });
});

describe('pageUrl', () => {
  it('uses Confluence links, else the pasted site, never a non-Atlassian host', () => {
    expect(pageUrl({ base: 'https://x.atlassian.net/wiki', webui: '/spaces/ENG/pages/262362/Arch' }, '262362')).toBe(
      'https://x.atlassian.net/wiki/spaces/ENG/pages/262362/Arch',
    );
    expect(pageUrl(undefined, '262362', 'https://x.atlassian.net/wiki/spaces/ENG/pages/262362/Arch')).toBe(
      'https://x.atlassian.net/wiki/pages/viewpage.action?pageId=262362',
    );
    expect(pageUrl(undefined, '1', 'https://evil.example.com/wiki/pages/1')).toBeNull();
  });
});
