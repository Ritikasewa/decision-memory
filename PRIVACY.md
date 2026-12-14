# Privacy policy: Decision Memory

*Last updated: 14 December 2026*

Decision Memory is an Atlassian Forge app for Jira and Confluence, built by an individual developer
for the Codegeist 2026 hackathon. This page explains, plainly, what data the app keeps, where, and
for how long.

## Short version

- The app runs entirely on Atlassian's Forge platform. **It has no servers of its own and sends
  nothing outside Atlassian.**
- It stores the decisions your team records, the Atlassian account IDs of the people involved, and
  an audit log of AI requests.
- **No data is sold, shared with third parties, or used for advertising or analytics.** The
  developer can't read the data stored on your site.

## What the app stores

All of it is stored for **your site only**, in the installation's own storage.

1. **Decisions**
   - The text you record or import: title, statement, rationale and tags.
   - The Jira project, the decision date, and the status and status changes.
   - The source: a link to the Confluence page or Jira issue where it was decided, that item's ID,
     and a short quote from it (at most 500 characters).
   - **Atlassian account IDs** of the decision owner, the person who created it, the person who
     approved it, and, for AI proposals, the person the AI acted for.
   - The change history: who did what and when, plus any note such as a withdrawal reason.
2. **Audit log of AI requests**, one entry per Rovo or MCP call:
   - the time, the channel (Rovo or MCP), and the **account ID** of the person the AI acted for;
   - the tool used and the request parameters, shortened. These may include the search words or
     plan text that person typed.
   - the number of results, and whether the request was allowed or denied, with the reason.
3. **Small technical records**
   - A counter used to number decisions (D-001, D-002…).
   - A cache per Jira issue of which decision IDs it matched (issue key, decision IDs, scores; no
     text).
4. **Jira app properties.** To serve the Rovo agent when it can't reach the ledger directly, the
   app keeps data in Jira app properties on your site:
   - a read-only copy of active and superseded, non-restricted decisions, without their history;
   - a short-lived queue of AI proposals and audit entries, deleted as soon as they are processed.

   Only the app itself can read these properties.

The app also **reads**, while it runs, the text of Jira issues and Confluence pages, user display
names, and Teamwork Graph data, such as who worked on a page. It doesn't keep this data, except for
the items listed above. All reads happen with the viewing user's permissions or are filtered by them.

The app doesn't store email addresses, display names, passwords or API tokens.

## Where the data lives

Everything is kept in **Atlassian Forge hosted storage** and Jira app properties on your own site.
Atlassian encrypts it at rest. It stays in the same data residency location as your Jira site.
Decision Memory has no external servers, databases or analytics, and declares no external network
access (egress).

Forge's logs can include technical details such as issue keys, decision IDs and error messages.
Logs never include decision text. Atlassian keeps these logs for a limited time.

## AI access (Rovo and MCP)

The Rovo agent and MCP clients reach your data only through the app's single access layer:

- AI can **read** decisions and **propose** new ones. Proposals are saved as *pending* until a
  person approves them. AI can never approve, edit, supersede, withdraw or delete anything.
- AI only sees decisions that the person it acts for can see in Jira and Confluence. It never sees
  decisions marked *restricted*. If a permission check fails, the request is refused.
- Every AI request is written to the audit log, which Jira admins can see. If the entry can't be
  written, the request is refused.

What the app returns to the AI is handled by that AI:

- **Rovo** is Atlassian's AI, covered by Atlassian's terms.
- An **MCP client** (such as Claude or Cursor) is chosen and connected by your organization. It
  works only after a site or org admin enables the app's MCP tools and a user signs in to it. Data
  returned to that client is then subject to that client's own terms.

## Retention and deletion

- Data is kept while the app is installed. Owners and admins can withdraw or reject decisions
  through the app, but the app does not offer hard deletion of individual decisions or audit
  entries. If you need a record removed, contact me (see below).
- **When the app is uninstalled**, Atlassian soft-deletes its Forge storage, keeps it for
  **28 days** (a site admin can ask Atlassian to recover it within 21 days), and then destroys it
  under Atlassian's data-retention policy. Reinstalling the app starts with empty storage.
- Atlassian's documentation does not say whether Jira also removes the Jira app properties listed
  in item 4 at uninstall. They can only be read by the app, which no longer runs once it is
  uninstalled.

See Atlassian's [Forge hosted storage data lifecycle](https://developer.atlassian.com/platform/forge/storage-reference/hosted-storage-data-lifecycle/).

## Your choices

- Site admins decide whether to install the app, on which Atlassian apps, and whether to enable its
  MCP tools.
- Mark a decision *restricted* to keep it away from AI completely.
- Uninstall the app at any time; the retention rules above then apply.

## Changes

If this policy changes, the new version is published here with a new date.

## Contact

Questions or requests about your data: **techgwt1960@gmail.com**
