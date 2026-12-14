/**
 * Core types for Decision Memory. Pure TypeScript: no Forge imports, so everything in
 * src/domain can be unit-tested without the platform.
 */

/** withdrawn = an active decision retired by its owner or an admin (e.g. logged by mistake). */
export type DecisionStatus = 'pending' | 'active' | 'superseded' | 'rejected' | 'withdrawn';

export type SourceType = 'confluence-page' | 'jira-issue' | 'jira-comment' | 'manual';

export interface DecisionSource {
  type: SourceType;
  id: string | null; // Confluence page ID, Jira issue ID or comment ID
  url: string | null;
  excerpt: string; // at most 500 characters
  localId?: string; // ADF decisionItem localId, so a re-import is skipped
}

export interface HistoryEntry {
  at: number; // epoch ms
  by: string; // accountId or "agent:rovo" / "agent:mcp"
  action: string; // "created" | "approved" | "rejected" | "superseded" | ...
  note?: string;
}

export interface Decision {
  id: string; // "D-007"
  title: string;
  statement: string;
  rationale: string;
  owner: string | null; // accountId of the person who owns the decision
  decidedAt: string; // ISO date (YYYY-MM-DD)
  status: DecisionStatus;
  supersedes: string | null;
  supersededBy: string | null;
  tags: string[]; // lower-case, deduplicated
  projectKey: string; // Jira project key: the access scope
  restricted: boolean; // never shown to AI callers
  source: DecisionSource;
  createdBy: string; // accountId, or "agent:rovo" / "agent:mcp"
  onBehalfOf?: string; // the human behind an AI caller
  createdVia: 'ui' | 'rovo' | 'mcp' | 'import';
  approvedBy: string | null;
  createdAt: number; // epoch ms
  updatedAt: number; // epoch ms
  searchText: string; // normalised tokens, used for search and matching
  history: HistoryEntry[];
}

/** What a caller sends when logging or proposing a decision. Everything is validated. */
export interface DecisionDraft {
  title: string;
  statement: string;
  rationale?: string;
  owner?: string | null;
  decidedAt?: string;
  tags?: string[] | string;
  projectKey: string;
  restricted?: boolean;
  source?: Partial<DecisionSource>;
  supersedes?: string | null;
}

/**
 * Who is calling. The accountId always comes from the Forge context, never from user or LLM input.
 */
export type Caller =
  | { kind: 'human'; channel: 'ui'; accountId: string }
  | { kind: 'ai'; channel: 'rovo' | 'mcp'; accountId: string | null; agent: string };

export interface AuditEntry {
  /** Set for write calls: the entry is written before the change and replaced with the outcome. */
  id?: string;
  at: number; // epoch ms
  channel: 'rovo' | 'mcp';
  caller: string; // "agent:rovo" | "mcp-client"
  accountId: string | null;
  tool: string;
  params: string; // JSON, truncated
  resultCount: number;
  allowed: boolean;
  reason: string;
}
