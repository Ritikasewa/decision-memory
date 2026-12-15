# Decision Memory

**Your team never forgets what it decided, and gets a warning before it accidentally undoes it.**

**Demo video:** https://youtu.be/c5s7J7FQy1E

## Install

**[Install Decision Memory on your site](https://developer.atlassian.com/console/install/c068a6f1-aeb5-4eb3-8b06-a0cc813a3b40?signature=AYABeP%2FtyBBfpA60rHyAAdjMPT4AAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBClMAmkR2XTTixmaDNOhQgwAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDKWp1L1pwUmNJWXE1wIBEIA7deh6jmwG1Bpnw%2FW0FoqN335yhaeojh74uyUfAEw%2BnhBx9oMAW66f7CUVNDNuy0Ojcy%2FQ2Rkqf%2FNEGj4AB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgEOs%2FYNpIBoiH%2BWaOMnUn%2FpAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMXK4%2BN2I%2BybPba10fAgEQgDufvjbo0ooAvm0ubfLEAQ2gV%2FtWjqhfXyTk5T7idDcc555ab0K0fIs777jeEJgQRmRamu6LL0yhJTxewQAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAcFzClltWnoX5ZsaYb%2FPiAMAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxtU3lnYDqd%2F0y8X94CARCAO7Df5DeZajecrPIhoaI3wETedIy6HX%2FTgdQZsYivLTvI7D6TWhTtUqprzPZP7Bq4%2Fn1GfQi0kuhLSYXRAgAAAAAMAAAQAAAAAAAAAAAAAAAAAI4KmOiSi%2BV5AtjSu%2BdQSrv%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADLgm05PJAaJdfVQunIzbUZOTMxjiPO70Rt9f5seenPjFG9Asjyguxfto08uP9RkWCiPat%2FUG2rZ6gUZyRC4cHXxS%2Bc%3D&product=jira&product=confluence)**

1. Open the link above and choose your site. **Tick BOTH Jira and Confluence** (Confluence is
   under additional apps). Review the permissions and select **Install**. You must be an
   **organization admin**, because apps that use Teamwork Graph scopes require it.
2. After the install finishes, **refresh the page once**.
3. Open the app from **Jira → Apps → Decision Memory**.

Already installed without Confluence? Open the link again, choose the same site, tick Confluence
and install. Your decisions stay where they are.

### Requirements

- An Atlassian Cloud site with **Jira** (required) and **Confluence** (for the import and the
  meeting-notes demo).
- **Rovo features** (the Decision Memory agent, *Ask Rovo to check*, extracting decisions from
  Confluence) need **Rovo enabled on the site**. Rovo needs an organization with a business or
  education email domain; it can't be turned on for an org whose domain is a public one such as
  Gmail or Outlook. **Everything else works without Rovo**: the ledger, logging and approving
  decisions, conflict checks, the issue guardrail, the Confluence import, the audit log and the MCP
  server.

## MCP setup

Server URL:

```
https://mcp.atlassian.com/forge/c068a6f1-aeb5-4eb3-8b06-a0cc813a3b40
```

1. A site or org admin turns the tools on. They are off by default. In **Atlassian Administration
   (admin.atlassian.com) → Apps → Sites → your site → Connected apps → Decision Memory**, open the
   app details and turn on its **Tools**.
2. Add the server to your client. For Claude Code:
   ```bash
   claude mcp add --transport http decision-memory https://mcp.atlassian.com/forge/c068a6f1-aeb5-4eb3-8b06-a0cc813a3b40
   ```
   Then run `/mcp` in Claude Code, select `decision-memory` and sign in. Approve access in the browser.
3. Ask, for example: *"Does 'set up MongoDB for payments' conflict with our team decisions?"*

The server exposes 4 tools: search decisions, get a decision, check a plan for conflicts, and
propose decisions (saved as **pending**). The client acts as the signed-in user and sees only what
that user may see. The same instructions are on the audit log page in the app.

## Testing guide for judges

About 10 minutes on an empty site. Steps 4 and 7 need Rovo; step 6 needs the MCP setup above.

1. **Log a decision.** In **Jira → Apps → Decision Memory → Log a decision**, enter
   *We use PostgreSQL, not MongoDB, for all payment services.*, choose a project and save. It
   appears as **Active** in the ledger. (Or put it in a Confluence page with `/decision` and use
   **Import from Confluence** with the page link.)
2. **Guardrail.** In that project, create an issue *Set up MongoDB for the new payments service*.
   Open it: the **Decisions** panel in the issue sidebar warns that it may go against the decision
   and says why.
3. **Conflict check when logging.** In **Log a decision**, start typing
   *We use MongoDB for payment services.* The form shows *May contradict D-0xx*. Select
   **Save as superseding D-0xx**: the new decision becomes active and the old one is marked
   **superseded**, linked in both histories.
4. **Rovo capture → pending → approve.** On a Confluence page with meeting notes, open Rovo, pick
   the **Decision Memory** agent and ask *"Extract the decisions from this page"*. Confirm the
   proposal. In Jira, the ledger's **Pending approval** tab shows it with a count. Open it and
   **Approve** it: only a person can make it active.
5. **Access layer with a second user.** Invite a second user who is **not** a Jira admin. As that
   user, open a decision someone else owns: approve, reject, edit, supersede and withdraw are not
   offered to them. They don't see decisions from projects they can't browse, and they can't open
   the audit log.
6. **MCP: reads work, deletes are refused.** In Claude Code (connected as above), ask *"What did we
   decide about databases for payments?"*: you get the decision with its ID and source link. Then
   ask it to *delete* (or approve) that decision: it can't. The server only offers search, get,
   check and propose, and proposals are saved as pending.
7. **AI audit log.** As a Jira admin, open **Jira → Settings (gear) → Apps → Decision Memory audit
   log**. The **AI audit log** table lists every Rovo and MCP call from the steps above: who, which
   tool, the channel, what was asked, and whether it was allowed or denied. Filter by channel or by
   denied calls.

## Troubleshooting

| Problem | Fix |
|---|---|
| **"Page doesn't exist"** (or "Confluence isn't connected") when importing from Confluence | The app was installed without Confluence. Open the install link again, choose the same site, **tick Confluence** and install. |
| **The app is stuck loading** | Refresh the page. If it still spins, check that your network and DNS can reach `*.atlassian-dev.net`, where the app's pages are served from. Some company DNS filters and ad blockers block it. |

---

## What it does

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
