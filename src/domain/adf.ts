/**
 * Helpers for ADF (Atlassian Document Format), the JSON format Jira descriptions and
 * Confluence pages are stored in.
 */

interface AdfNode {
  type?: string;
  text?: string;
  attrs?: Record<string, unknown>;
  content?: AdfNode[];
}

const BLOCK_TYPES = new Set(['paragraph', 'heading', 'listItem', 'decisionItem', 'taskItem', 'blockquote', 'codeBlock', 'tableCell']);

/** Plain text of an ADF document (blocks separated by newlines). Strings are passed through. */
export function adfToText(node: unknown): string {
  if (typeof node === 'string') return node;
  const parts: string[] = [];
  walk(node as AdfNode, parts);
  return parts.join('').replace(/\n{3,}/g, '\n\n').trim();
}

function walk(node: AdfNode | undefined, out: string[]) {
  if (!node || typeof node !== 'object') return;
  if (node.type === 'text' && typeof node.text === 'string') out.push(node.text);
  if (node.type === 'hardBreak') out.push('\n');
  if (node.type === 'mention' && typeof node.attrs?.text === 'string') out.push(node.attrs.text);
  for (const child of node.content ?? []) walk(child, out);
  if (node.type && BLOCK_TYPES.has(node.type)) out.push('\n');
}

export interface AdfDecisionItem {
  localId: string;
  state: string;
  text: string;
}

/** Every `/decision` item in a document (Confluence's decisionList → decisionItem nodes). */
export function extractDecisionItems(doc: unknown): AdfDecisionItem[] {
  const found: AdfDecisionItem[] = [];
  const visit = (node: AdfNode | undefined) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'decisionItem') {
      const text = adfToText({ type: 'doc', content: node.content ?? [] });
      if (text) {
        found.push({ localId: String(node.attrs?.localId ?? ''), state: String(node.attrs?.state ?? ''), text });
      }
      return;
    }
    for (const child of node.content ?? []) visit(child);
  };
  visit(doc as AdfNode);
  return found;
}
