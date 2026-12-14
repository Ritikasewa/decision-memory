# Decision Memory

**Your team never forgets what it decided, and gets a warning before it accidentally undoes it.**

Decision Memory is an Atlassian Forge app for Jira (required) and Confluence (optional). It keeps a
ledger of team decisions: what was decided, why, by whom, when and where. When someone opens a
Jira issue that goes against one of them, it warns right there in the issue.

> In March, the architecture meeting agreed: *"We use PostgreSQL, not MongoDB, for all payment
> services."* It's written down in a Confluence page nobody rereads. In June, Ravi creates
> *"Set up MongoDB for the new payments service"*. Decision Memory flags the issue at once:
> it names the decision, its owner and the meeting page, and lists who to talk to.

Built for Codegeist 2026, category *Apps for Software Teams*. Bonus parts: a Rovo agent, an
Atlassian MCP server, and Teamwork Graph (read-only).

---

## Features

| Where | What you get |
|---|---|
| **Jira → Apps → Decision Memory** (ledger) | Search and filter decisions (the default view is *Active + Pending*). Tabs: Pending approval (with a count), Log a decision, Import from Confluence. Each decision shows its source link, history, supersede chain and "Who to talk to". |
| **Issue sidebar → Decisions** (guardrail) | A yellow warning for strong matches ("may go against D-005", with the reason). A neutral list of related decisions ("not yet checked"). Decisions made on this issue are listed apart. The panel badge shows the count. **Ask Rovo to check** gives a verdict per decision. |
| **Issue ••• → Log as decision** | Turns the issue into a decision. The statement is prefilled, and the issue is linked as the source. |
| **Checks before saving** | While you type a new decision, the app shows "Already recorded as D-0xx?" for duplicates and "May contradict D-0xx" with *Save as superseding D-0xx*, plus related decisions. Pending proposals get the same check before approval. Nothing is ever rejected or superseded automatically. |
| **Confluence import** | Paste a page link. The app reads the page's `/decision` items, previews them, and imports them with the page as their source. Running it again skips decisions it already imported. |
| **Rovo agent "Decision Memory"** | Answers "what did we decide about X?" with IDs and clickable source links. Checks an issue or a plan and gives a verdict per decision (aligned / contradicts / unrelated). Reports contradictions between active decisions. Extracts decisions from meeting notes and proposes them as **pending**. |
| **MCP server** | The same tools for Claude, Cursor or any MCP client: search, get, check conflicts, propose (pending only). |
| **Admin → Decision Memory audit log** | Every Rovo and MCP call: who, which tool, what was asked, allowed or denied. Filters by channel and for denied calls. Also shows how to connect an MCP client. |
| **Teamwork Graph** | "Who to talk to": the decision owner, plus the people who worked on the Confluence page where it was decided. |

Lifecycle: **pending → active → superseded**. A decision can also be **rejected** (a pending one)
or **withdrawn** (an active one recorded by mistake; owner or admin only, a reason is required).
Every change is kept in the decision's history.

---

## Install (judges)

You need an Atlassian Cloud site with **Jira**. Confluence and Rovo are optional, but the full demo
uses both. You must be an **organization admin**, because installing apps that use Teamwork Graph
scopes requires it.

1. Open the installation link from the Devpost submission.
2. Choose your site and **Jira**, review the permissions, and select **Install**.
3. To use the Confluence import and the Rovo agent in Confluence, also install it on **Confluence**
   for the same site. Use the same link or *Admin → Connected apps*.
4. In Jira, open **Apps → Decision Memory**.

A quick tour on an empty site (about 5 minutes):

1. In Confluence, create a page with a decision: type `/decision`, then write
   *We use PostgreSQL, not MongoDB, for all payment services.*
2. In Jira, go to **Apps → Decision Memory → Import from Confluence**, paste the page link, choose
   a project, and import. The decision is now **Active**.
3. Create an issue: *Set up MongoDB for the new payments service*. The **Decisions** panel in the
   issue sidebar warns that it may go against the decision, and says why.
4. Optional, with Rovo: in the panel select **Ask Rovo to check**. On the Confluence page, ask the
   Decision Memory agent to *"Extract the decisions from this page"*.
5. As a Jira admin, open **Settings → Apps → Decision Memory audit log** to see the AI calls.

### Connect an MCP client (optional, Preview)

1. An org admin turns the tools on: **admin.atlassian.com → Apps → Sites → your site → Connected
   apps → Decision Memory → Tools**. They are off by default.
2. Add the server to your client. For Claude Code:
   `claude mcp add --transport http decision-memory https://mcp.atlassian.com/forge/c068a6f1-aeb5-4eb3-8b06-a0cc813a3b40`
   Then run `/mcp` and approve access in the browser.
3. Ask, for example: *"Does 'set up MongoDB for payments' conflict with our team decisions?"*

---

## Architecture

```
  Jira                                   Confluence
  ┌──────────────────────────────┐       ┌───────────────────────────┐
  │ Ledger page  (globalPage)    │       │ Meeting notes with        │
  │ Guardrail    (issueContext)  │       │ /decision items           │
  │ Log as decision (issueAction)│       └────────────┬──────────────┘
  │ Audit log    (adminPage)     │                    │ read only (REST, as the user)
  │ Issue trigger (created/upd.) │                    ▼
  └──────────────┬───────────────┘       ┌───────────────────────────┐
                 │ resolvers             │ Rovo agent + 5 actions    │
                 ▼                       │ MCP server: 4 mcp-* tools │
        ┌──────────────────────┐         └────────────┬──────────────┘
        │  ACCESS LAYER (one)  │◄─────────────────────┘
        │  policy · visibility │
        │  audit · fail closed │
        └──────────┬───────────┘
                   ▼
        Forge Custom Entity Store: decision · audit · counter
```

- **UI Kit** frontends (`src/frontend/`). Thin **resolvers** (`src/resolvers/`). Rovo/MCP
  **action handlers** (`src/actions/`).
- **Domain** (`src/domain/`): pure TypeScript with no Forge imports, unit tested. It covers the
  decision state machine, policy, visibility, search, matching, Confluence ADF parsing and
  markdown links.
- **Storage** (`src/store/`): Forge Custom Entity Store. Decision IDs `D-001…` are allocated with a
  conditional transaction on a counter entity, so they never collide.
- **One installation, one ledger.** In a Jira + Confluence installation, Confluence-side calls
  (Rovo in Confluence, MCP) use the same Jira-side ledger and audit log. For a Confluence-only
  context, a fallback bridge publishes a read-only snapshot of the ledger and queues proposals and
  audit entries in Jira app properties. Jira later re-validates each queued proposal and saves it
  as *pending*.
- **Matching is plain code, not an LLM.** It uses tags, labels and components, plus IDF-weighted
  keywords. Common software words weigh little, and aliases are merged (postgres = PostgreSQL,
  k8s = Kubernetes). It also detects ruled-out terms: in "PostgreSQL, *not MongoDB*", MongoDB is
  ruled out. Only a strong match triggers the warning; weaker ones are shown as "not yet checked".
  For a real judgement you ask Rovo.
- **No Forge LLM module.** All AI reasoning happens in the Rovo agent (prompt in
  `prompts/agent.md`) and calls the app through actions.

## Access-layer guarantees

Every read and write goes through **one** module, `src/access/accessLayer.ts`. The UI, Rovo and
MCP share it. Its rules are covered by tests (`test/accessLayer.test.ts`, `test/actions.test.ts`):

1. **People decide, AI proposes.** AI callers (Rovo, MCP) can only read and *propose*. Proposals
   are always saved as **pending** and owned by the person the AI acted for. Approve, reject, edit,
   supersede and withdraw are refused for AI.
2. **Identity comes from Forge, never from inputs.** The account ID is taken from the Forge
   context. A call with no user is refused.
3. **You only see what you could already see.** Results are filtered by Jira project access and
   by access to the source (Confluence page or Jira issue). If a permission check fails, AI
   requests **fail closed**.
4. **Restricted decisions are never returned to AI.**
5. **Every AI call is audited**, allowed or denied, with its channel (Rovo or MCP), user, tool and
   parameters. **If the audit entry can't be written, the call is refused** and no data is
   returned. AI write calls are logged *before* anything changes.
6. **Only the owner or a Jira admin** can approve, reject, edit, supersede or withdraw a decision.
   Only Jira admins can read the audit log; the resolver checks this again on every call.
7. **No hidden existence leaks.** "Not found" and "not allowed" look the same to the caller.
8. **Nothing automatic.** Duplicates and contradictions are pointed out but never acted on without
   a person.

### Permissions (scopes)

| Scope | Why |
|---|---|
| `storage:app` | The ledger, audit log and ID counter |
| `read:jira-work` | Read the issue being checked; list projects |
| `read:jira-user` | Show owner names |
| `read:permission:jira` | Check project access for an AI caller's user |
| `read:page:confluence`, `read:confluence-content.permission` | Read meeting pages for import and extraction; check page access |
| `read:graph:user:atlassian`, `read:graph:page:confluence` | Teamwork Graph "Who to talk to" (read-only, as the viewing user) |
| `read:app-data:jira`, `write:app-data:jira` | The Confluence-only fallback bridge (snapshot and queue in app properties) |

The app does not write to Jira issues or Confluence pages.

---

## Build from source

Requirements: Node 22+ and the [Forge CLI](https://developer.atlassian.com/platform/forge/getting-started/).

```bash
npm install
npm test             # vitest: domain rules, matching, access layer, actions
npm run typecheck
forge register       # gives the app your own app ID (manifest.yml)
forge deploy -e development
forge install -e development -p Jira        # then again with -p Confluence
```

## Honest limitations

- Decision Memory doesn't listen to meetings. It only knows decisions written down as text in
  Confluence or Jira, or logged by hand.
- Matching is keyword-based. It can miss a contradiction worded very differently, and may list
  related decisions that turn out to be fine. That's why weaker matches say "not yet checked" and
  why Rovo gives the verdict.
- `rovo:mcp`, MCP connections from third-party clients, and the Teamwork Graph API are
  **Preview** features in Forge. On a small or new site, the graph may have little data; the
  "Who to talk to" section then shows only the owner.
- The optional setting to post a comment on the issue when a conflict is found was not built. The
  app never writes to issues.
