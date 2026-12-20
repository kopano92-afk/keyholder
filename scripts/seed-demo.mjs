#!/usr/bin/env node
// Fills a DEMO Jira project and Confluence space with realistic support-team work, so Keyholder
// has something to find. Everything it makes is labelled "keyholder-seed", and --cleanup removes
// exactly those items again.
//
// Run from the app folder:  npm run seed            (creates the demo data)
//                           npm run seed:drift      (adds newer tickets that an existing guide does not cover)
//                           npm run seed:cleanup    (deletes everything labelled keyholder-seed)
// Settings come from .env (copy .env.example). It refuses to run unless:
//   - SEED_SITE is an https://<name>.atlassian.net address, and
//   - SEED_CONFIRM_SITE repeats that same address, to show you meant this site.
//
// APIs used (all Atlassian Cloud REST, Basic auth with email + API token):
//   GET  /rest/api/3/myself
//   GET  /rest/api/3/project/{key}
//   GET  /rest/api/3/issue/createmeta/{key}/issuetypes
//   POST /rest/api/3/issue                    (epics, then child issues with parent.key)
//   POST /rest/api/3/issue/{key}/comment
//   GET/POST /rest/api/3/issue/{key}/transitions
//   POST /rest/api/3/search/jql               (cleanup)
//   DELETE /rest/api/3/issue/{key}            (cleanup)
//   GET  /wiki/api/v2/spaces?keys=
//   POST /wiki/api/v2/pages
//   POST /wiki/rest/api/content/{id}/label
//   GET  /wiki/rest/api/content/search?cql=   (cleanup)
//   DELETE /wiki/api/v2/pages/{id}            (cleanup: moves pages to the trash)

const SEED_LABEL = 'keyholder-seed';
const GUIDE_LABEL = 'keyholder-guide';

// ---------- settings ----------

function fail(message) {
  console.error(`\nStopped: ${message}\n`);
  process.exit(1);
}

const env = process.env;
const site = String(env.SEED_SITE || '').replace(/\/+$/, '');
if (!/^https:\/\/[a-z0-9][a-z0-9-]{0,62}\.atlassian\.net$/.test(site)) {
  fail('SEED_SITE must look like https://your-demo-site.atlassian.net');
}
if (String(env.SEED_CONFIRM_SITE || '').replace(/\/+$/, '') !== site) {
  fail('SEED_CONFIRM_SITE must repeat SEED_SITE exactly. This guards against seeding a real site by mistake.');
}
const projectKey = String(env.SEED_PROJECT_KEY || '').toUpperCase();
if (!/^[A-Z][A-Z0-9_]{0,19}$/.test(projectKey)) fail('SEED_PROJECT_KEY must be an existing Jira project key, for example SUP');
const spaceKey = String(env.SEED_SPACE_KEY || '');
if (!/^[A-Za-z0-9~]{1,255}$/.test(spaceKey)) fail('SEED_SPACE_KEY must be an existing Confluence space key');

// The first account is you. Extra accounts (other test users on the demo site) make the data
// look like a real team: without them, one person did everything and every area is red.
const accounts = [{ email: env.SEED_EMAIL, token: env.SEED_API_TOKEN }];
for (let i = 2; i <= 5; i += 1) {
  if (env[`SEED_EMAIL_${i}`] && env[`SEED_API_TOKEN_${i}`]) {
    accounts.push({ email: env[`SEED_EMAIL_${i}`], token: env[`SEED_API_TOKEN_${i}`] });
  }
}
if (!accounts[0].email || !accounts[0].token) fail('SEED_EMAIL and SEED_API_TOKEN are required');

const cleanup = process.argv.includes('--cleanup');
const drift = process.argv.includes('--drift');
// Which area gets the newer tickets for the "guide out of date" demo. Defaults to Month-end report.
const driftArea = String(env.SEED_DRIFT_AREA || 'Month-end report').trim();

// ---------- HTTP ----------

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function request(account, method, path, body) {
  const auth = Buffer.from(`${account.email}:${account.token}`).toString('base64');
  for (let attempt = 1; ; attempt += 1) {
    const response = await fetch(`${site}${path}`, {
      method,
      headers: {
        Authorization: `Basic ${auth}`,
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if ((response.status === 429 || response.status === 503) && attempt < 6) {
      const wait = Math.min(Number(response.headers.get('retry-after')) || 2 ** attempt, 30);
      await sleep(wait * 1000);
      continue;
    }
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`${method} ${path} failed with HTTP ${response.status}: ${text.slice(0, 300)}`);
    }
    return text ? JSON.parse(text) : null;
  }
}

const enc = encodeURIComponent;
const adf = (text) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const slug = (name) =>
  name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
const escapeXml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Deterministic "random" so two runs give the same story.
let seed = 20261221;
const rand = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const pick = (list) => list[Math.floor(rand() * list.length)];

// ---------- demo story ----------
// owner: index into the people list; share: how much of the work the owner does.
const AREAS = [
  {
    name: 'Refunds',
    owner: 0,
    share: 0.85,
    tasks: ['Refund stuck in pending for order', 'Partial refund for damaged item on order', 'Refund to expired card for order', 'Duplicate refund raised for order', 'Refund approval over the limit for order'],
    notes: ['Checked the payment provider dashboard, the refund is queued behind the nightly batch.', 'Over-limit refunds need the finance sign-off form before I push them.', 'Card expired, so I sent a store credit code instead.', 'Reversed the duplicate in the payment provider and noted it on the order.'],
    pages: ['How refunds flow through the payment provider', 'Refund limits and who approves what'],
  },
  {
    name: 'Billing disputes',
    owner: 1,
    share: 0.8,
    tasks: ['Chargeback received for invoice', 'Customer disputes annual renewal on invoice', 'Tax amount questioned on invoice', 'Bank reversal on invoice'],
    notes: ['Uploaded the delivery proof to the chargeback portal.', 'Renewal reminder emails were sent, attached the log.', 'VAT was applied for the billing country, explained to the customer.', 'Disputes portal needs evidence within 7 days, done today.'],
    pages: ['Chargeback evidence checklist', 'Dispute deadlines by card network'],
  },
  {
    name: 'Onboarding',
    owner: 2,
    share: 0.4,
    tasks: ['New account setup for customer', 'Data import help for customer', 'Kickoff call notes for customer', 'SSO setup question from customer'],
    notes: ['Shared the import template and booked a follow-up.', 'SSO needs their IdP metadata, asked for it.', 'Walked them through the admin console.', 'Import finished, 3 rows had bad dates and were fixed.'],
    pages: ['Onboarding call script', 'Data import template notes'],
  },
  {
    name: 'Month-end report',
    owner: 0,
    share: 0.9,
    tasks: ['Month-end ticket volume report for', 'Fix totals in month-end report for', 'Add refunds tab to month-end report for', 'Late data in month-end report for'],
    notes: ['The export only works after the warehouse sync at 02:00, so I run it in the morning.', 'Totals were off because cancelled orders were counted, filter updated.', 'The pivot sheet lives in my drive, I copy it into the shared folder after.', 'Finance wants it by the 3rd working day.'],
    pages: ['Month-end report: where the numbers come from', 'Month-end report formulas', 'Month-end report: known gaps'],
  },
  {
    name: 'Supplier returns',
    owner: 3,
    share: 0.6,
    tasks: ['Return to supplier for batch', 'Supplier credit note missing for batch', 'Faulty stock report for batch', 'Collection booking for batch'],
    notes: ['Supplier portal needs the RMA number first.', 'Credit note arrived, matched to the batch.', 'Booked collection for Thursday.', 'Photos of the faulty stock attached.'],
    pages: ['Supplier returns process', 'Supplier contacts and portals'],
  },
  {
    name: 'Escalations',
    owner: 4,
    share: 0.75,
    guide: true, // has a fresh handover guide, so Keyholder shows it as covered
    tasks: ['VIP complaint escalated about order', 'Social media complaint about order', 'Exec escalation for account', 'Repeat complaint about order'],
    notes: ['Called the customer back within the hour.', 'Looped in the team lead and agreed a goodwill credit.', 'Posted a public reply and moved to DM.', 'Added to the weekly escalation review.'],
    pages: ['Escalation playbook', 'Goodwill credit guidelines'],
  },
];
// New work that shows up after a guide is written, for the "guide out of date" demo.
// Each story repeats one new phrase across several tickets, so Keyholder sees it as a recurring topic.
const DRIFT_STORIES = {
  Refunds: {
    tasks: ['Refund by instant EFT for order', 'Instant EFT refund bounced for order'],
    notes: ['Instant EFT refunds need the bank reversal form, the payment provider cannot do them.', 'Sent the bank reversal form for the instant EFT payment and told the customer 3 days.', 'Bank reversal form was rejected because the reference was missing, sent it again.'],
  },
  'Billing disputes': {
    tasks: ['Pre-arbitration notice for invoice', 'Second chargeback after pre-arbitration on invoice'],
    notes: ['Pre-arbitration needs a new evidence pack within 10 days, not the first one.', 'Built the evidence pack for pre-arbitration with the signed contract.', 'Lost pre-arbitration because the evidence pack had no delivery proof.'],
  },
  Onboarding: {
    tasks: ['SCIM provisioning for customer', 'SCIM provisioning errors for customer'],
    notes: ['SCIM provisioning needs the bearer token generated from the admin console first.', 'Turned on SCIM provisioning and checked the first users synced.', 'SCIM provisioning failed on duplicate emails, cleaned them up.'],
  },
  'Month-end report': {
    tasks: ['Currency conversion wrong in month-end report for', 'Add currency conversion to month-end report for'],
    notes: ['Waited for the exchange rate file from treasury before running the export.', 'Treasury sent the exchange rate file late, so I used last month\'s rates and flagged it to finance.', 'The new dollar column needs the exchange rate file loaded into the pivot sheet first.'],
  },
  'Supplier returns': {
    tasks: ['Customs return declaration for batch', 'Cross-border supplier return for batch'],
    notes: ['Cross-border returns need a customs return declaration before collection.', 'Filed the customs return declaration with the clearing agent.', 'Collection was refused because the customs return declaration was missing.'],
  },
  Escalations: {
    tasks: ['Ombudsman complaint about order', 'Ombudsman case update for order'],
    notes: ['Ombudsman cases need a written response within 15 working days.', 'Logged the ombudsman case number on the order and replied in writing.', 'Ombudsman asked for the call recording, sent it with the case number.'],
  },
};
const DRIFT_TICKETS = 4;

const ISSUES_PER_AREA = 20;
const RESOLVED_SHARE = 0.7;

// ---------- helpers ----------

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next;
      next += 1;
      results[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

async function issueTypes(account) {
  const body = await request(account, 'GET', `/rest/api/3/issue/createmeta/${enc(projectKey)}/issuetypes?maxResults=100`);
  const types = (body.issueTypes || body.values || []).filter((t) => !t.subtask);
  const epic = types.find((t) => t.hierarchyLevel === 1) || types.find((t) => String(t.name).toLowerCase() === 'epic');
  const task = types.find((t) => String(t.name).toLowerCase() === 'task') || types.find((t) => (t.hierarchyLevel ?? 0) === 0 && t !== epic);
  if (!epic) fail(`Project ${projectKey} has no Epic issue type.`);
  if (!task) fail(`Project ${projectKey} has no Task issue type.`);
  return { epicId: epic.id, taskId: task.id };
}

async function moveToDone(account, key) {
  const { transitions = [] } = await request(account, 'GET', `/rest/api/3/issue/${enc(key)}/transitions`);
  const done = transitions.find((t) => t.to?.statusCategory?.key === 'done');
  if (!done) return false;
  await request(account, 'POST', `/rest/api/3/issue/${enc(key)}/transitions`, { transition: { id: done.id } });
  return true;
}

/** Picks who does a piece of work: the owner with probability `share`, otherwise someone else. */
function personFor(area, people) {
  const owner = people[area.owner % people.length];
  if (people.length === 1 || rand() < area.share) return owner;
  const others = people.filter((p) => p !== owner);
  return pick(others);
}

// ---------- seed ----------

async function seedAll() {
  console.log(`Seeding ${projectKey} and space ${spaceKey} on ${site}`);
  const people = [];
  for (const account of accounts) {
    const me = await request(account, 'GET', '/rest/api/3/myself');
    people.push({ ...account, accountId: me.accountId, name: me.displayName });
  }
  console.log(`People: ${people.map((p) => p.name).join(', ')}`);
  if (people.length < 3) {
    console.log('Note: with fewer than 3 people, most areas will show as high risk. Add SEED_EMAIL_2.. for a richer demo.');
  }

  const main = people[0];
  await request(main, 'GET', `/rest/api/3/project/${enc(projectKey)}`);
  const { epicId, taskId } = await issueTypes(main);
  const spaces = await request(main, 'GET', `/wiki/api/v2/spaces?keys=${enc(spaceKey)}&limit=1`);
  const space = spaces.results?.[0];
  if (!space) fail(`Confluence space ${spaceKey} was not found, or ${main.email} cannot see it.`);

  let issueCount = 0;
  let commentCount = 0;
  let pageCount = 0;

  for (const area of AREAS) {
    const epic = await request(main, 'POST', '/rest/api/3/issue', {
      fields: {
        project: { key: projectKey },
        issuetype: { id: epicId },
        summary: area.name,
        labels: [SEED_LABEL],
        description: adf(`Support work for ${area.name.toLowerCase()}. Demo data for Keyholder.`),
      },
    });
    console.log(`Epic ${epic.key}: ${area.name}`);

    const children = Array.from({ length: ISSUES_PER_AREA }, (_, i) => ({
      summary: `${pick(area.tasks)} ${1000 + Math.floor(rand() * 9000)}`,
      assignee: personFor(area, people),
      resolve: rand() < RESOLVED_SHARE,
      comments: Array.from({ length: 1 + Math.floor(rand() * 3) }, () => ({ by: personFor(area, people), text: pick(area.notes) })),
      i,
    }));

    await mapLimit(children, 4, async (child) => {
      const issue = await request(main, 'POST', '/rest/api/3/issue', {
        fields: {
          project: { key: projectKey },
          issuetype: { id: taskId },
          parent: { key: epic.key },
          summary: child.summary,
          labels: [SEED_LABEL],
          assignee: { accountId: child.assignee.accountId },
          description: adf(`Customer request about ${area.name.toLowerCase()}.`),
        },
      });
      issueCount += 1;
      for (const comment of child.comments) {
        await request(comment.by, 'POST', `/rest/api/3/issue/${enc(issue.key)}/comment`, { body: adf(comment.text) });
        commentCount += 1;
      }
      if (child.resolve && !(await moveToDone(main, issue.key))) {
        console.log(`  ${issue.key}: no transition to Done, left open`);
      }
    });

    const label = slug(area.name);
    const pageSpecs = area.pages.map((title) => ({ title, guide: false }));
    if (area.guide) pageSpecs.push({ title: `Handover guide: ${area.name} (${projectKey})`, guide: true });
    for (const spec of pageSpecs) {
      const author = spec.guide ? main : personFor(area, people);
      const page = await request(author, 'POST', '/wiki/api/v2/pages', {
        spaceId: space.id,
        status: 'current',
        title: `${spec.title} [${projectKey} demo]`,
        body: {
          representation: 'storage',
          value: `<p>${escapeXml(`${spec.title}. Demo page for the ${area.name} area, written for Keyholder's demo.`)}</p><ul><li>${escapeXml(pick(area.notes))}</li><li>${escapeXml(pick(area.notes))}</li></ul>`,
        },
      });
      const labels = [SEED_LABEL, label, ...(spec.guide ? [GUIDE_LABEL] : [])].map((name) => ({ prefix: 'global', name }));
      await request(main, 'POST', `/wiki/rest/api/content/${enc(page.id)}/label`, labels);
      pageCount += 1;
    }
  }
  console.log(`\nDone: ${AREAS.length} epics, ${issueCount} issues, ${commentCount} comments, ${pageCount} pages.`);
  console.log('Open the Keyholder page in the project, save the settings with this space key, and click Scan now.');
}

// ---------- newer work for the "guide out of date" demo ----------

async function seedDrift() {
  const story = DRIFT_STORIES[driftArea];
  if (!story) fail(`SEED_DRIFT_AREA must be one of: ${Object.keys(DRIFT_STORIES).join(', ')}`);
  const main = accounts[0];
  const me = await request(main, 'GET', '/rest/api/3/myself');
  const found = await request(main, 'POST', '/rest/api/3/search/jql', {
    jql: `project = "${projectKey}" AND labels = "${SEED_LABEL}" ORDER BY created ASC`,
    fields: ['summary', 'issuetype'],
    maxResults: 100,
  });
  const epic = (found.issues || []).find((i) => i.fields?.issuetype?.hierarchyLevel === 1 && i.fields?.summary === driftArea);
  if (!epic) fail(`No seeded epic called "${driftArea}" in ${projectKey}. Run npm run seed first.`);
  const { taskId } = await issueTypes(main);
  console.log(`Adding ${DRIFT_TICKETS} newer tickets to ${epic.key} (${driftArea}), done by ${me.displayName}`);
  for (let i = 0; i < DRIFT_TICKETS; i += 1) {
    const issue = await request(main, 'POST', '/rest/api/3/issue', {
      fields: {
        project: { key: projectKey },
        issuetype: { id: taskId },
        parent: { key: epic.key },
        summary: `${story.tasks[i % story.tasks.length]} ${2000 + i * 37}`,
        labels: [SEED_LABEL],
        assignee: { accountId: me.accountId },
        description: adf(`Customer request about ${driftArea.toLowerCase()}.`),
      },
    });
    await request(main, 'POST', `/rest/api/3/issue/${enc(issue.key)}/comment`, { body: adf(story.notes[i % story.notes.length]) });
    if (!(await moveToDone(main, issue.key))) console.log(`  ${issue.key}: no transition to Done, left open`);
    console.log(`  ${issue.key}`);
  }
  console.log('\nDone. On the Keyholder page click Scan now: if the area has a guide that does not mention this, it shows "Guide out of date".');
}

// ---------- cleanup ----------

async function cleanupAll() {
  const main = accounts[0];
  console.log(`Removing everything labelled ${SEED_LABEL} from ${projectKey} and ${spaceKey} on ${site}`);
  const keys = [];
  let nextPageToken;
  do {
    const page = await request(main, 'POST', '/rest/api/3/search/jql', {
      jql: `project = "${projectKey}" AND labels = "${SEED_LABEL}" ORDER BY created DESC`,
      fields: ['issuetype'],
      maxResults: 100,
      ...(nextPageToken ? { nextPageToken } : {}),
    });
    for (const issue of page.issues || []) keys.push({ key: issue.key, epic: issue.fields?.issuetype?.hierarchyLevel === 1 });
    nextPageToken = page.isLast ? undefined : page.nextPageToken;
  } while (nextPageToken);

  // Children first, then epics.
  const ordered = [...keys.filter((k) => !k.epic), ...keys.filter((k) => k.epic)];
  await mapLimit(ordered.filter((k) => !k.epic), 4, (k) => request(main, 'DELETE', `/rest/api/3/issue/${enc(k.key)}`));
  for (const k of ordered.filter((k) => k.epic)) await request(main, 'DELETE', `/rest/api/3/issue/${enc(k.key)}?deleteSubtasks=true`);
  console.log(`Deleted ${ordered.length} issues.`);

  const cql = `space = "${spaceKey}" AND label = "${SEED_LABEL}" AND type = page`;
  let removed = 0;
  for (;;) {
    const found = await request(main, 'GET', `/wiki/rest/api/content/search?cql=${enc(cql)}&limit=50`);
    const results = found.results || [];
    if (!results.length) break;
    for (const page of results) {
      await request(main, 'DELETE', `/wiki/api/v2/pages/${enc(page.id)}`);
      removed += 1;
    }
  }
  console.log(`Moved ${removed} Confluence pages to the trash.`);
}

(cleanup ? cleanupAll() : drift ? seedDrift() : seedAll()).catch((error) => fail(error.message));
