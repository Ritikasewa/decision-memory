/**
 * Reads the facts the guardrail matcher needs from a Jira issue.
 * `as` is "user" from the UI (Jira then checks the user may see the issue) or "app" from the trigger.
 */
import { asApp, asUser, route } from '@forge/api';
import { adfToText } from '../domain/adf';
import type { IssueFacts } from '../domain/matching';

interface IssueResponse {
  id: string;
  key: string;
  fields: {
    summary?: string;
    description?: unknown; // ADF document
    labels?: string[];
    components?: { name: string }[];
    project?: { key: string };
  };
}

export class IssueNotVisibleError extends Error {}

export async function fetchIssueFacts(issueIdOrKey: string, as: 'user' | 'app'): Promise<IssueFacts> {
  const requester = as === 'user' ? asUser() : asApp();
  const res = await requester.requestJira(
    route`/rest/api/3/issue/${issueIdOrKey}?fields=summary,description,labels,components,project`,
  );
  if (res.status === 403 || res.status === 404) throw new IssueNotVisibleError(`Issue ${issueIdOrKey} is not visible`);
  if (!res.ok) throw new Error(`Jira returned ${res.status} for issue ${issueIdOrKey}`);
  const issue = (await res.json()) as IssueResponse;
  return {
    id: issue.id,
    key: issue.key,
    projectKey: issue.fields.project?.key ?? '',
    summary: issue.fields.summary ?? '',
    description: adfToText(issue.fields.description ?? '').slice(0, 20_000),
    labels: issue.fields.labels ?? [],
    components: (issue.fields.components ?? []).map((c) => c.name),
  };
}

/**
 * Display names for a few account IDs, read as the user (so Jira applies its own profile
 * visibility rules). Unknown or hidden users are simply left out.
 */
export async function displayNames(accountIds: string[]): Promise<Record<string, string>> {
  const unique = [...new Set(accountIds.filter(Boolean))].slice(0, 10);
  const entries = await Promise.all(
    unique.map(async (id) => {
      try {
        const res = await asUser().requestJira(route`/rest/api/3/user?accountId=${id}`);
        if (!res.ok) return null;
        const user = (await res.json()) as { displayName?: string };
        return user.displayName ? ([id, user.displayName] as const) : null;
      } catch {
        return null;
      }
    }),
  );
  return Object.fromEntries(entries.filter((e): e is readonly [string, string] => e !== null));
}
