import { describe, expect, it, vi } from 'vitest';

vi.mock('@forge/api', () => ({}));
vi.mock('@forge/kvs', () => ({}));
vi.mock('../src/access', () => ({}));
vi.mock('../src/integrations/jira', () => ({}));
vi.mock('../src/store/bridge', () => ({}));
vi.mock('../src/store/decisions', () => ({}));

const { appIdFrom } = await import('../src/resolvers/admin');

describe('MCP endpoint on the admin page', () => {
  it('takes the app id from the module localId', () => {
    expect(appIdFrom('ari:cloud:ecosystem::extension/c068a6f1-aeb5-4eb3-8b06-a0cc813a3b40/0d6f9a6e-1111-2222-3333-444455556666/static/dm-admin')).toBe(
      'c068a6f1-aeb5-4eb3-8b06-a0cc813a3b40',
    );
    expect(appIdFrom(undefined)).toBeNull();
  });
});
