# Keyholder

Keyholder finds the work in a Jira project that only one person really understands, and helps
that person hand it over before they go on leave or move on.

- **Find:** a scan reads the project's resolved issues, comments and labelled Confluence pages
  over a time window, and scores each epic, component or label by how much of the work one
  person did. Areas are marked High risk, Some risk, Covered or Not enough data.
- **Capture:** a project admin clicks Capture on a risky area. Keyholder creates a Jira task
  assigned to the keyholder, asking for a handover.
- **Interview:** the keyholder opens the Keyholder Rovo agent. It asks 6 to 10 questions grounded
  in their own tickets, drafts a handover guide, and saves it to Confluence only after they
  approve it. Before showing the draft, it checks the draft against the keyholder's own tickets
  and asks about recurring topics the draft leaves out. Passwords and keys are stripped before saving.
- **Ask:** anyone can ask a question ("How do we refund an expired card?") from the Keyholder page
  or Rovo. The agent answers only from saved guides the person can read, with links to them.
- **Connect:** the same guide search and risk list are exposed as an MCP server, so tools like
  Claude, Cursor or VS Code can ask Keyholder directly, as the signed-in user.
- **Cover:** a fresh guide (90 days or newer) turns the area to Covered. Suggest a backup names a
  teammate from the Teamwork Graph, or the second-biggest contributor when the graph is off.
- **Keep it true:** every scan checks each saved guide against the tickets that came after it. If
  newer tickets keep mentioning something the guide never covers, the area drops to Some risk, names
  the new topics, and **Update guide** runs a short interview about just those topics.
- **Plan for leave:** "What if someone left?" shows, for any person, which areas would be stranded
  or exposed and how far the resilience score would drop, with **Capture all** to ask for every
  missing handover at once. The agent and MCP clients can ask the same question.
- **Measure it:** a resilience score from 0 to 100 (how much of the recent work would carry on if
  any one person were away), saved after every scan and saved guide, with a trend line.

Built with Atlassian Forge only: a Jira project page (Custom UI), a Rovo agent with six actions,
a Rovo MCP server, a queue consumer for scans and a weekly scheduled trigger. No outside AI and no
outside servers: topic checks and guide search are plain code that runs inside Forge.
Data stays in Forge storage and your own Jira and Confluence.

## What is in this folder

| Path | What it does |
| --- | --- |
| `manifest.yml` | Forge modules, functions, scopes |
| `src/index.js` | Exports every function handler |
| `src/resolvers/index.js` | Backend for the project page (overview, settings, scan, capture, interview, backup) |
| `src/scan/` | Scan worker (`consumer.js`), risk scoring (`score.js`), Jira and Confluence calls |
| `src/actions/` | Rovo actions: interview brief, coverage check, save handover guide, list risky areas, search handover guides, simulate a departure |
| `src/agent/prompt.md` | The Rovo agent's instructions |
| `src/lib/` | Storage, validation, permissions, HTTP retry, secret redaction, guide page format, Teamwork Graph, ticket topics (`topics.js`, `keyholderWork.js`), guide search (`guideSearch.js`), out-of-date guides (`drift.js`), resilience score and leave simulation (`resilience.js`, `scoreHistory.js`) |
| `src/triggers/weeklyScan.js` | Weekly re-scan of every configured project |
| `static/keyholder-ui/` | The Keyholder page (React + Vite) |
| `scripts/seed-demo.mjs` | Fills a demo project and space with realistic data, and removes it again |
| `tests/` | Unit tests for scoring, redaction, page format, validation, topics, coverage and guide search |
| `CHANGES.md` | What changed in each update, and how to redeploy |

## Before you start

- Node.js 22 or newer, and npm.
- A free Atlassian developer site with Jira, Confluence and Rovo:
  <https://developer.atlassian.com/platform/forge/getting-started/> links to the sign-up.
- An Atlassian API token for the Forge CLI:
  <https://id.atlassian.com/manage-profile/security/api-tokens>
- A Jira project (for example key `SUP`) and a Confluence space (for example key `SUP`) on that site.
  You must be a project admin of the Jira project.

## Deploy to your demo site

Run these in a terminal, inside this folder.

1. Install the Forge CLI and the app's packages.
   ```
   npm install -g @forge/cli
   npm install
   cd static/keyholder-ui && npm install && cd ../..
   ```
2. Sign in to Forge with your email and API token.
   ```
   forge login
   ```
3. Register the app. `manifest.yml` holds the ID of the Keyholder app this repo was built with.
   If you deploy your own copy, run this once: it gives the app its own ID and writes it into
   `manifest.yml`.
   ```
   forge register
   ```
   When it asks for a name, type `Keyholder`.
4. Check the app. This also runs the permission check that needs your login.
   ```
   npm test
   forge lint
   ```
   Both should report no problems.
5. Build the page and deploy.
   ```
   npm run build:ui
   forge deploy
   ```
6. Install it on your demo site. Pick Jira when asked, and enter your site, for example
   `your-demo-site.atlassian.net`. Then install it on Confluence too, because the app writes guides there.
   ```
   forge install --product jira
   forge install --product confluence
   ```
   Approve the scopes when asked. If Forge says Rovo is part of the install, accept it.
7. Open your Jira project. In the left sidebar, under Apps, click **Keyholder**.
8. In Settings, enter the Confluence space key, keep 180 days and Epics + Components, and click
   **Save settings**. Then click **Scan now**. The page refreshes by itself when the scan is done.

When you change code later, run `npm run build:ui` (if you changed the page) and `forge deploy` again.
You only need `forge install --upgrade` when the scopes in `manifest.yml` change.
To watch the backend logs while you test: `forge logs` (or `forge tunnel` for live logs).

## Ask the guides, coverage check and MCP

- **Ask the guides.** On the Keyholder page, type a question in the Ask box and click **Ask**.
  Rovo opens with the Keyholder agent, which searches the saved guides of every configured project
  (as you, so you only get guides you can read) and answers with links. You can also ask the agent
  directly: "How do we handle a refund on an expired card?"
- **Coverage check.** During an interview, before showing the draft, the agent compares it with
  the topics that keep coming up in the keyholder's own tickets. It asks about up to three topics
  the draft misses, naming an example ticket. The saved page gets a coverage box, and the risk
  table shows "Covers X of Y ticket topics" under the guide link.
- **MCP server (preview).** `manifest.yml` exposes `search-handover-guides` and `list-risky-areas`
  through a `rovo:mcp` module. A site or org admin turns it on once: admin.atlassian.com, Apps,
  Sites, your site, Connected apps, Keyholder, Details, then turn on the option to expose tools to
  MCP-compatible apps. Then add this server URL to an MCP client (Claude, Cursor, VS Code):
  `https://mcp.atlassian.com/forge/50dbbcdb-4325-41c3-a897-4ee8883f169a`
  The client signs in with Atlassian, and every call runs as that person.

## Out-of-date guides, leave simulator and resilience score

- **Out-of-date guides.** Nothing to set up. After a guide is saved, each scan compares it with the
  area's newer tickets (created, resolved or commented on after the guide). At least 3 newer
  tickets are needed, and a topic has to come up in 2 of them (3 for a single word). The guide is
  read as the app during the scan, and as the keyholder during the update interview.
- **What if someone left?** On the Keyholder page, pick a person and click **Simulate**. Only
  project admins see it. **Capture all** makes at most 10 handover tasks per click. In Rovo: "What
  happens if Kopano Kheswa leaves tomorrow? Project SUP." The same `simulate-departure` tool is on
  the MCP server.
- **Resilience score.** Covered areas count fully, Some risk half, High risk nothing, weighted by
  each area's activity points; areas with too little activity are left out.

## Fill the demo site with data

The seed script creates 6 epics (Refunds, Billing disputes, Onboarding, Month-end report,
Supplier returns, Escalations), 120 tasks with 1 to 3 comments each, about 70% resolved, and
13 labelled Confluence pages, including one fresh handover guide. Everything is labelled
`keyholder-seed`.

1. Copy `.env.example` to `.env` and fill it in. `.env` is ignored by git.
2. For a realistic team, invite up to 4 test users to the demo site (Settings > User management),
   give them access to the project and space, make an API token for each, and add them as
   `SEED_EMAIL_2` and `SEED_API_TOKEN_2` and so on. With only you, every area is High risk.
3. Run it:
   ```
   npm run seed
   ```
4. To show an out-of-date guide: once an area has a saved guide, add newer tickets to it, then scan.
   ```
   npm run seed:drift
   ```
   It uses `SEED_DRIFT_AREA` from `.env` (default Month-end report). For a one-off area:
   `SEED_DRIFT_AREA=Refunds npm run seed:drift`.
5. To remove the demo data later (deletes the labelled issues and moves the labelled pages to the trash):
   ```
   npm run seed:cleanup
   ```

Planned result with 5 people: Refunds and Month-end report High risk (you are the keyholder),
Billing disputes High risk, Supplier returns Some risk, Onboarding Covered by a shared team,
Escalations Covered by its fresh guide.

## Optional: backup suggestions from the Teamwork Graph

Without this, Suggest a backup names the area's second-biggest contributor. With it, Keyholder
prefers a teammate from the keyholder's Atlassian team.

1. Make sure your demo site has Atlassian Teams with members (People > Teams).
2. An org admin approves the app's Teamwork Graph scopes if Atlassian administration asks for it.
3. Open the Teamwork Graph Query Builder from the Forge developer console for this app, create a
   persisted query with this Cypher, and give it the parameter `id`:
   ```
   MATCH (u:AtlassianUser {ari: $id})-[:atlassian_user_is_in_atlassian_team]->(t:AtlassianTeam)
         <-[:atlassian_user_is_in_atlassian_team]-(m:AtlassianUser)
   WHERE m.ari <> $id
   RETURN collect(distinct m) as teammates
   ```
4. Save it, copy its query key, and set it as an app variable, then deploy:
   ```
   forge variables set TWG_TEAMMATES_QUERY_KEY <the query key>
   forge deploy
   ```
If the key is not set, the scopes are not approved or the graph returns nothing, Keyholder quietly
falls back to the second contributor.

## Day 1 checks (do these first, before polishing anything)

1. **Rovo credits:** open Rovo chat on the demo site, pick the Keyholder agent and ask
   "Which areas in my project depend on one person?". If it answers, Rovo and its credits work.
   If Rovo says it is out of credits or not turned on, check Atlassian administration > Rovo.
2. **Card prompt:** click Capture on a High risk area. Check that a task appears, assigned to the
   keyholder, and that Start interview opens Rovo chat with the prompt filled in. If Rovo does not
   open, Keyholder shows a message; you can still say "Start my Keyholder handover interview" in Rovo chat.
3. **Team map:** click Suggest a backup. "(from the Teamwork Graph)" means the graph works; a
   contributor name without it means the fallback works. Either is fine for the demo.

## Things to know

- Only project admins see the risk table and names. Everyone else sees only their own handover requests.
- The scan runs as the app, so it sees issues the admin may not. The interview brief runs as the
  keyholder, so the agent only shows them tickets they can see.
- A scan of a very large project stops after about 13 minutes and saves what it has, marked as partial.
- The agent never asks for passwords or keys, and the save step removes anything that looks like one
  (tokens, keys, card numbers) before the page is written.

## Licence

Copyright (c) 2026 Kopano Kheswa. All rights reserved.

This code is shared so it can be read and judged. No licence is granted: you may not copy, change,
distribute or reuse any part of it without written permission.
