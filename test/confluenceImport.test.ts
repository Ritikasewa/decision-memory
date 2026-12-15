import { describe, expect, it } from 'vitest';
import {
  classifyPageFailure,
  CONFLUENCE_NOT_CONNECTED,
  ConfluenceNotConnectedError,
  decodeTinyCode,
  encodeTinyCode,
  pageUrl,
  parsePageId,
  parsePageLink,
  planImport,
  tinyLinkMatches,
  titleFromText,
} from '../src/domain/confluenceImport';
import { ValidationError } from '../src/domain/decision';
import { buildDecision } from '../src/domain/decision';

describe('parsePageId', () => {
  it('reads the usual link shapes and bare IDs', () => {
    expect(parsePageId('https://x.atlassian.net/wiki/spaces/ENG/pages/123456/Architecture+meeting')).toBe('123456');
    expect(parsePageId('https://x.atlassian.net/wiki/spaces/ENG/pages/123456')).toBe('123456');
    expect(parsePageId('https://x.atlassian.net/wiki/spaces/ENG/pages/edit-v2/123456')).toBe('123456');
    expect(parsePageId('https://x.atlassian.net/wiki/pages/viewpage.action?pageId=987')).toBe('987');
    expect(parsePageId(' 42 ')).toBe('42');
  });
  it('refuses junk', () => {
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

describe('short links (/wiki/x/<code>)', () => {
  it('decodes the code to the page ID', () => {
    expect(decodeTinyCode('dwAB')).toBe('65655');
    expect(parsePageLink('https://x.atlassian.net/wiki/x/dwAB')).toEqual({ pageId: '65655', tinyCode: 'dwAB' });
    expect(parsePageLink('https://x.atlassian.net/wiki/x/dwAB?atlOrigin=abc')).toEqual({ pageId: '65655', tinyCode: 'dwAB' });
  });

  it('round-trips small and large page IDs, including - and _ characters', () => {
    for (const id of ['1', '255', '65655', '98765', '1234567', '4294967296', '98304212345', '9007199254740993']) {
      const code = encodeTinyCode(id);
      expect(code).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(decodeTinyCode(code)).toBe(id);
    }
  });

  it('refuses bad codes', () => {
    expect(decodeTinyCode('')).toBeNull();
    expect(decodeTinyCode('AAAA')).toBeNull(); // page 0
    expect(decodeTinyCode('abc!')).toBeNull();
    expect(decodeTinyCode('AAAAAAAAAAAA')).toBeNull(); // too long
    expect(parsePageLink('https://x.atlassian.net/wiki/x/')).toBeNull();
  });

  it("checks the page's own short link matches", () => {
    expect(tinyLinkMatches('/x/dwAB', 'dwAB')).toBe(true);
    expect(tinyLinkMatches('/wiki/x/dwAB', 'dwAB')).toBe(true);
    expect(tinyLinkMatches('/x/dwABx', 'dwAB')).toBe(false);
    expect(tinyLinkMatches('/x/DWAB', 'dwAB')).toBe(false);
    expect(tinyLinkMatches(undefined, 'dwAB')).toBe(false);
  });
});

describe('Confluence not connected', () => {
  it('a refused probe means Confluence is not connected, never "page doesn\'t exist"', () => {
    expect(classifyPageFailure(404, 'refused')).toBe('not-connected');
    expect(classifyPageFailure(403, 'refused')).toBe('not-connected');
    expect(classifyPageFailure(null, 'refused')).toBe('not-connected');
  });

  it('a working probe means the page is missing or hidden', () => {
    expect(classifyPageFailure(404, 'ok')).toBe('not-found');
    expect(classifyPageFailure(403, 'ok')).toBe('not-found');
  });

  it('anything else is an ordinary error, not a claim about the page', () => {
    expect(classifyPageFailure(404, 'other')).toBe('error');
    expect(classifyPageFailure(null, 'ok')).toBe('error');
  });

  it('the error carries the install instructions and is relayed like any validation error', () => {
    const err = new ConfluenceNotConnectedError();
    expect(err).toBeInstanceOf(ValidationError);
    expect(err.message).toBe(CONFLUENCE_NOT_CONNECTED);
    expect(err.message).toContain('tick Confluence and install');
  });
});
