/**
 * Markdown links for the AI agent. Rovo renders markdown, but the model sometimes drops the URL
 * part of a link ("[Architecture meeting]"). Giving it a finished link to copy avoids that.
 */
import type { Decision } from './types';

/** `[label](url)` for https URLs only; characters that would break the markdown are escaped. */
export function markdownLink(label: string, url: string | null | undefined): string | null {
  if (!url || !/^https:\/\/[^\s]+$/.test(url)) return null;
  const safeLabel = label.replace(/[[\]\\]/g, '').replace(/\s+/g, ' ').trim() || 'source';
  const safeUrl = url.replace(/\(/g, '%28').replace(/\)/g, '%29');
  return `[${safeLabel}](${safeUrl})`;
}

/** Link to where a decision was made: "[KAN-3](…)" for an issue, "[Confluence page: …](…)" for a page. */
export function sourceLink(d: Pick<Decision, 'id' | 'source'>): string | null {
  const { type, url, excerpt } = d.source;
  if (type === 'jira-issue') {
    const key = /^([A-Z][A-Z0-9_]+-\d+)\b/.exec(excerpt ?? '')?.[1];
    return markdownLink(key ? `Jira issue ${key}` : `Jira issue where ${d.id} was decided`, url);
  }
  if (type === 'confluence-page') return markdownLink(`Confluence page where ${d.id} was decided`, url);
  return markdownLink(`Source of ${d.id}`, url);
}
