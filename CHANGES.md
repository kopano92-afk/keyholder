# Changes

## 15 Dec 2026: fixes from the live test, plus three new features

### The three fixes

1. **Scan banner stayed after the scan finished.** The page now clears the "Scan started" notice
   as soon as a refresh shows the scan is no longer queued or running. Other notices (errors,
   "Settings saved") are left alone.
2. **The Rovo agent added descriptions that were not in the data** ("financial processing",
   "critical reporting task"). The agent's instructions now open with grounding rules: describe an
   area only by its name, risk level and reason; no importance words; anything not in the tickets
   or said by the keyholder goes under Open questions. The risky-areas and interview-brief actions
   also tell the agent this in their answers.
3. **Real app ID in the repo.** `manifest.yml` now has
   `ari:cloud:ecosystem::app/50dbbcdb-4325-41c3-a897-4ee8883f169a`, the same ID your local copy
   already has, so a fresh copy deploys to your app without `forge register`.

### The three new features, and why these

What is big in AI right now: agents connecting to tools over MCP, answers grounded in your own
documents with citations, and agents that check their own work before handing it over. Codegeist
2026 also has a $1,500 bonus prize for the best MCP app. Each feature below fits Keyholder's story
(get knowledge out of one person's head before they go) and runs inside Forge with no new scopes,
no new paid services and no outside AI.

1. **Keyholder MCP server.** A `rovo:mcp` module exposes two read-only tools,
   `search-handover-guides` and `list-risky-areas`, to MCP clients such as Claude, Cursor and
   VS Code. Calls run as the signed-in person, so the existing permission checks still apply
   (only project admins get the risk list). This is a Forge preview feature and is off until a
   site admin turns it on.
2. **Ask the handover guides.** Anyone can ask a question from the Keyholder page or in Rovo. The
   app reads the saved guide pages as that person (so nobody sees a guide they cannot open), ranks
   the lines with BM25 keyword search, strips anything that looks like a secret, and gives the agent
   the best excerpts with links, section names, keyholder and guide age. The agent answers only
   from those and says when no guide covers the question.
3. **Coverage self-check.** Before showing a draft guide, the agent calls a new action that finds
   the topics that keep coming up in the keyholder's own tickets (for example "store credit code"
   in SUP-5 and SUP-7) and checks which ones the draft leaves out. The agent asks about up to three
   gaps, one at a time. On save, the app checks again itself, adds a coverage box to the Confluence
   page and shows "Covers X of Y ticket topics" in the risk table.

### Files changed

| File | What changed |
| --- | --- |
| `manifest.yml` | Real app ID; new conversation starter; two new Rovo actions (`check-guide-coverage`, `search-handover-guides`) and their functions (`check-coverage-fn`, `search-guides-fn`); new `rovo:mcp` module `keyholder-mcp` with two tools. No scope changes. |
| `src/index.js` | Exports the two new action handlers. |
| `src/agent/prompt.md` | Rewritten: grounding rules first; interview uses the brief's recurring topics; coverage check before the draft is shown; new section for answering questions from guides. |
| `src/actions/getInterviewBrief.js` | Uses the new shared ticket collector; adds `recurringTopics`; note tells the agent not to describe the area before the keyholder does. |
| `src/actions/saveHandoverGuide.js` | Works out coverage on the server, adds it to the page and stores it on the area; reply includes the coverage figure and topics not covered. |
| `src/actions/listRiskyAreas.js` | Note tells the agent to describe areas only by name, level and reason. |
| `src/lib/confluenceFormat.js` | New coverage box (green when 80% or more, otherwise a note listing what is missing). |
| `src/scan/confluence.js` | New `getPageWithBody` to read one page's content as the user. |
| `src/scan/consumer.js` | Keeps a guide's coverage figure across re-scans while the guide page is the same. |
| `static/keyholder-ui/src/App.jsx` | Banner fix; Ask box shown to everyone. |
| `static/keyholder-ui/src/api.js` | Shared "open Rovo" helper; new `askGuides`. |
| `static/keyholder-ui/src/components/AreaTable.jsx` | Shows "Covers X of Y ticket topics" under a guide link. |
| `static/keyholder-ui/src/styles.css` | Styles for the Ask box. |
| `README.md` | Describes the new features, MCP setup and the app ID. |

### Files added

| File | What it does |
| --- | --- |
| `src/actions/checkGuideCoverage.js` | Rovo action: compares a draft with the keyholder's ticket topics and lists the gaps with example tickets. Keyholder or project admin only. |
| `src/actions/searchHandoverGuides.js` | Rovo and MCP action: searches saved guides the person can read and returns cited excerpts. |
| `src/lib/topics.js` | Finds recurring two- and three-word topics in tickets (stop words, simple stemming) and measures how many a draft covers. |
| `src/lib/keyholderWork.js` | Collects a keyholder's resolved, open and commented tickets in an area; shared by the brief, coverage check and save. |
| `src/lib/guideSearch.js` | Turns a guide page into sections and lines, and ranks lines against a question with BM25. |
| `static/keyholder-ui/src/notice.js` | Notice types, the banner-clearing rule, and the question cleaner for the Ask box. |
| `static/keyholder-ui/src/components/AskGuides.jsx` | The Ask box on the Keyholder page. |
| `tests/features.test.js` | 15 tests for topics, coverage, guide search, the coverage box, the banner rule and the Ask prompt. |
| `CHANGES.md` | This file. |

### What was tested

- `npm test`: 34 tests pass (19 old, 15 new).
- `npm run build:ui`: builds.
- Forge's own manifest and code checks (15 of them, run offline): no problems. The permission
  check needs a login, so run `forge lint` yourself (step 4 below).
- Both new actions were run once against mocked Jira, Confluence and storage: the search answered
  from the readable guide and skipped a guide the user could not read; the coverage check found
  "store credit code" missing with SUP-5 and SUP-7 as examples.
- **Not tested live:** anything on your demo site, and the MCP server (needs an admin to turn it
  on and an MCP client to sign in).

## How to redeploy on your Mac

Download the new `keyholder.zip`, then in Terminal:

```
cd ~/hackathons
mv keyholder keyholder-old
unzip ~/Downloads/keyholder.zip -d .
cp keyholder-old/.env keyholder/.env
cd keyholder
npm install
cd static/keyholder-ui && npm install && cd ../..
npm test
forge lint
npm run build:ui
forge deploy -e production
forge install list
```

If `forge deploy` or `forge install list` says the installation needs an upgrade (new modules can
count as a major version), run:

```
forge install --upgrade -e production --site one-atlas-rcnq.atlassian.net --product jira
forge install --upgrade -e production --site one-atlas-rcnq.atlassian.net --product confluence
```

Once it works, you can delete `~/hackathons/keyholder-old`.

## What to try on the demo site (one-atlas-rcnq.atlassian.net)

1. **Banner fix.** Keyholder tab, click **Scan now**. When the table updates, the "Scan started"
   line should be gone.
2. **Grounded agent.** In Rovo, Keyholder agent: "Which areas in SUP depend on one person?" Each
   area should come back with only its name, level and reason.
3. **Coverage check.** Click **Capture** on another high-risk area (for example Month-end report),
   then **Start interview**. Answer briefly, then say you're done. Before the draft, the agent
   should ask about a topic from your tickets that you did not mention. Approve the save, open the
   Confluence page and look for the coverage box near the bottom; back on the Keyholder tab, the
   area shows "Covers X of Y ticket topics" (reload the page if it does not show yet).
4. **Ask the guides.** In the Ask box on the Keyholder page, type "How do we refund an expired
   card?" and click **Ask**. Rovo opens and the answer should cite the Refunds guide with a link.
5. **MCP server.** In admin.atlassian.com: Apps, Sites, one-atlas-rcnq, Connected apps, Keyholder,
   Details, then turn on the option to expose tools to MCP-compatible apps. In an MCP client add
   `https://mcp.atlassian.com/forge/50dbbcdb-4325-41c3-a897-4ee8883f169a`, sign in, and ask it to
   search the Keyholder handover guides.
