# Changes

## 20 Dec 2026: three standout features for the Codegeist video

Most tools stop at "this person is a single point of failure". Keyholder now goes three steps
further, all inside Forge, with no new scopes, no outside AI and no paid services:

1. **"What if someone left?" (leave simulator).** Pick a person on the Keyholder page (or ask the
   Rovo agent, or any MCP client: "What happens if Kopano leaves tomorrow?"). Keyholder shows every
   area they work in as **Stranded** (nobody else did even 30% of the work and there is no
   up-to-date guide), **Exposed** (they did most of it), **Has a guide** or **Shared**, who the next
   person is, the risk level after they leave, and how far the resilience score would drop.
   **Capture all** then creates one handover task per area in a single click.
2. **Living guides (out-of-date guide detection).** A guide used to count as "Covered" for 90 days
   no matter what. Now every scan reads each saved guide and the tickets that came after it. If
   newer tickets keep mentioning something the guide never covers (for example "exchange rate
   file" in 4 new Month-end tickets), the area turns to **Some risk** with a reason that names the
   topics and the tickets. The button becomes **Update guide**: the agent runs a short update
   interview that asks only about the new topics, keeps the rest of the guide, and saves it again.
3. **Resilience score with a trend.** One number from 0 to 100 at the top of the page: how much of
   the project's recent work would carry on if any one person were away (covered areas count
   fully, some risk half, high risk nothing, weighted by how much work each area has). It is saved
   after every scan and every saved guide, so the page shows a trend line and "+16 since the last
   check (a guide was saved)". The agent also reports the score change when it saves a guide.

Why these stand out for judging: they turn a static risk report into a loop that keeps itself
true (guides that notice when they go stale), give managers a question they actually ask ("what if
she leaves?") with a one-click fix, and give the video a clear before-and-after number. The new
`simulate-departure` action is shared by the Rovo agent (Best Rovo Agent bonus) and the MCP
server (Best MCP App bonus).

### No new scopes, no reinstall

`manifest.yml` gets one new Rovo action, one new function, one new MCP tool and one new
conversation starter. The scopes are unchanged, so `forge deploy` is enough. If Forge still says
the installation needs an upgrade, run the two `forge install --upgrade` lines below.

### Files changed

| File | What changed |
| --- | --- |
| `manifest.yml` | New action `simulate-departure` (function `simulate-departure-fn`), added to the agent's actions and to the MCP server's tools; new conversation starter "What happens if someone on my team leaves tomorrow?". Scopes unchanged. |
| `src/index.js` | Exports the new `simulateDeparture` handler. |
| `src/scan/jira.js` | The scan also reads each issue's `created` date (to tell which tickets are newer than a guide). |
| `src/scan/consumer.js` | Groups issues by area; after scoring, reads each saved guide (as the app) and runs the out-of-date check; saves the resilience score to the history; the scan status now counts out-of-date guides (`driftCount`). A failed guide check or score save never fails the scan. |
| `src/resolvers/index.js` | Capture logic moved into `createCapture` (shared by Capture and Capture all). An out-of-date guide gets an "update" task that names the new topics. New resolvers `simulateDeparture` and `captureAll` (project admins only; the person must be in the latest scan; at most 10 tasks per click). The overview now includes the resilience score, its history and the list of people for the simulator. |
| `src/actions/getInterviewBrief.js` | Update mode: when the guide is out of date, the brief includes the current guide's sections (read as the keyholder, so Confluence permissions apply) and the new topics with example tickets. |
| `src/actions/saveHandoverGuide.js` | Clears the out-of-date flag on save, records the new resilience score, and returns the score before and after to the agent. |
| `src/actions/listRiskyAreas.js` | Returns the resilience score and, per area, the topics an out-of-date guide misses. |
| `src/agent/prompt.md` | New "Update interviews" section; managers section covers the score, out-of-date guides and `simulate-departure` (never a judgement of the person); the agent mentions the score going up after a save. |
| `src/lib/storage.js` | New key `history:PROJECT` with `getHistory` and `setHistory`. |
| `static/keyholder-ui/src/App.jsx` | Shows the score card above the areas and the leave simulator below them; scan line mentions out-of-date guides. |
| `static/keyholder-ui/src/api.js` | New `simulateDeparture` and `captureAll` calls. |
| `static/keyholder-ui/src/components/AreaTable.jsx` | "Guide out of date" note under the reason, naming the new topics and example tickets. |
| `static/keyholder-ui/src/components/CaptureButton.jsx` | Says **Update guide** instead of Capture when the guide is out of date. |
| `static/keyholder-ui/src/styles.css` | Styles for the score card, the out-of-date note and the simulator. |
| `scripts/seed-demo.mjs` | New `--drift` mode: adds 4 newer, resolved tickets to one seeded area, with a new recurring topic per area, so the out-of-date check has something to find in the demo. |
| `package.json` | New script `npm run seed:drift`. |
| `.env.example` | New optional `SEED_DRIFT_AREA` (default Month-end report). |
| `README.md` | Describes the three features and the drift demo. |

### Files added

| File | What it does |
| --- | --- |
| `src/lib/resilience.js` | The resilience score, its history, the people list and the leave simulation (pure code). |
| `src/lib/drift.js` | Finds tickets newer than a guide, the topics they keep mentioning that the guide misses, and marks the area (pure code). |
| `src/lib/scoreHistory.js` | Saves the score after a scan or a saved guide. |
| `src/actions/simulateDeparture.js` | Rovo and MCP action: finds the person by name (asks when two people match) and returns the simulation. Project admins only, changes nothing. |
| `static/keyholder-ui/src/score.js` | Score word (Fragile, Building, Resilient), trend line and change, outcome labels. |
| `static/keyholder-ui/src/components/ResilienceCard.jsx` | The score card with its trend line. |
| `static/keyholder-ui/src/components/DepartureSim.jsx` | "What if someone left?": person picker, results table, Capture all. |
| `tests/standout.test.js` | 13 tests for the score, history, simulation, name matching, out-of-date check and page helpers. |

### What was tested

- `npm test`: 47 tests pass (34 old, 13 new).
- `npm run build:ui`: builds. The new panels were also rendered with sample data to check the text.
- Forge's manifest schema check and its 15 offline code and manifest checks: no problems. Run
  `forge lint` yourself for the permission check that needs your login.
- A full scan was run against mocked Jira, Confluence and storage: the Month-end report guide
  turned to Some risk with "exchange rate file" named, the score was saved, and the simulation
  dropped the score from 36 to 14 for the keyholder.
- **Not tested live:** anything on your demo site, the Rovo agent's replies to the new action and
  the update interview, and the MCP tool.

### How to redeploy on your Mac

Download the new `keyholder.zip` to Downloads, then in Terminal:

```
cd ~/hackathons
mv keyholder keyholder-before-standout
unzip ~/Downloads/keyholder.zip -d .
cp keyholder-before-standout/.env keyholder/.env
cd keyholder
npm install
npm test
npm run build:ui
forge lint
forge deploy -e production
```

`npm test` should say 47 pass, and `forge lint` should show no errors. Only if `forge deploy` says
the installation needs an upgrade:

```
forge install --upgrade -e production --site one-atlas-rcnq.atlassian.net --product jira
forge install --upgrade -e production --site one-atlas-rcnq.atlassian.net --product confluence
```

### What to try on the demo site (one-atlas-rcnq.atlassian.net)

1. **Score.** Keyholder tab, **Scan now**. When it finishes, the score card appears at the top
   (the trend line starts after the second scan or saved guide).
2. **Leave simulator.** Under "What if someone left?", pick yourself and click **Simulate**. You
   should see your areas as Stranded, Escalations as Has a guide, and the score before and after.
   **Capture all** creates the missing handover tasks (skip it if you want to keep the board tidy
   for the video).
3. **Rovo.** Ask the Keyholder agent: "What happens if Kopano Kheswa leaves tomorrow? Project SUP."
4. **Out-of-date guide.** Refunds already has a guide from your test on 14 Dec. Run
   `SEED_DRIFT_AREA=Refunds npm run seed:drift`, then **Scan now**. Refunds should turn to Some
   risk with "Guide out of date" naming the new topics (they should be "bank reversal form" and
   "instant EFT"). Click
   **Update guide**, then **Start interview**: the agent should ask only about those topics, show
   the full guide with your answers added, and save it. Scan again: Refunds is Covered and the
   score goes up.
   For the video's Month-end report story, run `npm run seed:drift` after saving that guide.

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

### How to redeploy on your Mac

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

### What to try on the demo site (one-atlas-rcnq.atlassian.net)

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
