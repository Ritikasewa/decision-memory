/**
 * Jira Forge app properties (`/rest/forge/1/app/properties`). Only this app can read or write them,
 * always with asApp(). They work from Confluence-side code too (via requestJira), which is what
 * makes them usable as the bridge between the two products' separate storage.
 */
import { asApp, route } from '@forge/api';

export async function getProperty<T>(key: string): Promise<T | null> {
  const res = await asApp().requestJira(route`/rest/forge/1/app/properties/${key}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`app property ${key}: ${res.status}`);
  const body = (await res.json()) as { value?: unknown };
  return parsePropertyValue<T>(body.value);
}

/**
 * Jira returns an app property's value as a JSON *string* (seen in development, 2026-12-14), not as
 * the object we stored. Parse it back; a value that isn't JSON is returned as is.
 */
export function parsePropertyValue<T>(value: unknown): T | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') return value as T;
  try {
    return JSON.parse(value) as T;
  } catch {
    return value as T;
  }
}

export async function putProperty(key: string, value: unknown): Promise<void> {
  const res = await asApp().requestJira(route`/rest/forge/1/app/properties/${key}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(value),
  });
  if (!res.ok) throw new Error(`app property ${key}: ${res.status} ${await res.text()}`);
}

export async function deleteProperty(key: string): Promise<void> {
  const res = await asApp().requestJira(route`/rest/forge/1/app/properties/${key}`, { method: 'DELETE' });
  if (!res.ok && res.status !== 404) throw new Error(`app property ${key}: ${res.status}`);
}

export async function listPropertyKeys(prefix: string): Promise<string[]> {
  const res = await asApp().requestJira(route`/rest/forge/1/app/properties`);
  if (!res.ok) throw new Error(`app property keys: ${res.status}`);
  const body = (await res.json()) as { keys?: { key: string }[] };
  return (body.keys ?? []).map((k) => k.key).filter((k) => k.startsWith(prefix));
}
