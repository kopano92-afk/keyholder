import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resilienceScore, appendHistory, peopleInAreas, simulateDeparture, departureHeadline, HISTORY_LIMIT } from '../src/lib/resilience.js';
import { ticketsAfterGuide, guideTextForDrift, stripKeyholderBoxes, detectDrift, applyDrift } from '../src/lib/drift.js';
import { buildGuidePage } from '../src/lib/confluenceFormat.js';
import { matchPerson } from '../src/actions/simulateDeparture.js';
import { scoreBand, sparkline, scoreDelta } from '../static/keyholder-ui/src/score.js';

const NOW = new Date('2026-12-20T10:00:00Z');
const daysAgo = (n) => new Date(NOW.getTime() - n * 86400000).toISOString();

const KOP = { accountId: 'acc-kop', displayName: 'Kopano Kheswa' };
const LERATO = { accountId: 'acc-lerato', displayName: 'Lerato Dube' };
const SIPHO = { accountId: 'acc-sipho', displayName: 'Sipho Nkosi' };

const contrib = (person, points, total) => ({ ...person, points, share: Math.round((points / total) * 100) / 100 });

// A project shaped like the demo: Kop holds Refunds and Month-end report alone, Onboarding is shared,
// Escalations has a fresh guide, one area has too little activity.
const AREAS = [
  { id: 'epic:SUP-1', name: 'Refunds', level: 'red', totalPoints: 100, keyholderAccountId: KOP.accountId, contributors: [contrib(KOP, 85, 100), contrib(LERATO, 15, 100)] },
  { id: 'epic:SUP-64', name: 'Month-end report', level: 'red', totalPoints: 50, keyholderAccountId: KOP.accountId, contributors: [contrib(KOP, 50, 50)] },
  { id: 'epic:SUP-43', name: 'Onboarding', level: 'green', totalPoints: 100, keyholderAccountId: null, contributors: [contrib(SIPHO, 40, 100), contrib(KOP, 35, 100), contrib(LERATO, 25, 100)] },
  {
    id: 'epic:SUP-106', name: 'Escalations', level: 'green', totalPoints: 50, keyholderAccountId: null, guideDate: daysAgo(6), guideUrl: 'https://x.atlassian.net/wiki/g',
    contributors: [contrib(LERATO, 40, 50), contrib(KOP, 10, 50)],
  },
  { id: 'epic:SUP-85', name: 'Supplier returns', level: 'amber', totalPoints: 60, keyholderAccountId: SIPHO.accountId, contributors: [contrib(SIPHO, 36, 60), contrib(LERATO, 24, 60)] },
  { id: 'epic:SUP-200', name: 'Tiny', level: 'none', totalPoints: 3, keyholderAccountId: null, contributors: [contrib(KOP, 3, 3)] },
];

test('resilienceScore weights each level by how much work the area has', () => {
  const r = resilienceScore(AREAS);
  // green 150 * 1 + amber 60 * 0.5 + red 150 * 0 = 180 of 360 points
  assert.equal(r.score, 50);
  assert.deepEqual(r.counts, { red: 2, amber: 1, green: 2, none: 1 });
  assert.equal(r.totalPoints, 360);
  assert.equal(resilienceScore([]).score, null);
  assert.equal(resilienceScore([{ level: 'none', totalPoints: 2 }]).score, null);
  assert.equal(resilienceScore([{ level: 'weird', totalPoints: 5 }]).counts.none, 1);
});

test('appendHistory keeps newest last, merges near-duplicates and caps the length', () => {
  let h = [];
  h = appendHistory(h, { at: daysAgo(14), score: 20, counts: { red: 3 }, trigger: 'scan' });
  h = appendHistory(h, { at: daysAgo(7), score: 33, counts: { red: 2 }, trigger: 'scan' });
  h = appendHistory(h, { at: new Date(Date.parse(daysAgo(7)) + 30000).toISOString(), score: 34, counts: {}, trigger: 'guide' });
  assert.deepEqual(h.map((p) => p.score), [20, 34]);
  assert.equal(h[1].trigger, 'guide');
  h = appendHistory(h, { at: NOW.toISOString(), score: null, counts: {} });
  assert.equal(h.length, 2, 'a scan with no score adds nothing');
  for (let i = 0; i < 40; i += 1) h = appendHistory(h, { at: new Date(NOW.getTime() + i * 3600000).toISOString(), score: i, counts: {} });
  assert.equal(h.length, HISTORY_LIMIT);
  assert.equal(h[h.length - 1].score, 39);
  assert.deepEqual(appendHistory('junk', { at: NOW.toISOString(), score: 5, counts: {} }).length, 1);
});

test('peopleInAreas lists keyholders first', () => {
  const people = peopleInAreas(AREAS);
  assert.equal(people[0].accountId, KOP.accountId);
  assert.equal(people[0].keyholderOf, 2);
  assert.equal(people.length, 3);
});

test('simulateDeparture shows what would be stranded if the keyholder left', () => {
  const sim = simulateDeparture(AREAS, KOP.accountId, { now: NOW });
  assert.equal(sim.displayName, 'Kopano Kheswa');
  const byName = Object.fromEntries(sim.areas.map((a) => [a.name, a]));
  assert.equal(byName.Refunds.outcome, 'stranded');
  assert.match(byName.Refunds.reason, /85%.*Lerato Dube.*15%/);
  assert.equal(byName['Month-end report'].outcome, 'stranded');
  assert.equal(byName['Month-end report'].nextPerson, null);
  assert.equal(byName.Escalations.outcome, 'cushioned');
  assert.equal(byName.Onboarding.outcome, 'fine');
  assert.equal(byName.Onboarding.levelAfter, 'green');
  assert.equal(sim.areas[0].outcome, 'stranded', 'stranded areas come first');
  assert.deepEqual(sim.counts, { stranded: 2, exposed: 0, cushioned: 1, fine: 1 });
  assert.ok(!sim.areas.some((a) => a.name === 'Tiny'), 'areas with too little activity are left out');
  assert.deepEqual(sim.capturable.sort(), ['epic:SUP-1', 'epic:SUP-64']);
  // Kop did 85 + 50 + 35 + 10 = 180 of the 360 points in areas with enough activity.
  assert.equal(sim.shareOfAllWork, 0.5);
  assert.equal(sim.scoreNow, 50);
  assert.ok(sim.scoreAfter <= sim.scoreNow);
  assert.match(departureHeadline(sim), /Kopano Kheswa did 50% .* 2 areas would be left with no up-to-date guide and nobody else/);
});

test('simulateDeparture: a person who holds most of an area is exposed, and the level never improves', () => {
  const sim = simulateDeparture(AREAS, SIPHO.accountId, { now: NOW });
  const returns = sim.areas.find((a) => a.name === 'Supplier returns');
  assert.equal(returns.outcome, 'exposed');
  assert.equal(returns.levelAfter, 'amber');
  const onboarding = sim.areas.find((a) => a.name === 'Onboarding');
  assert.equal(onboarding.levelAfter, 'green');
  assert.match(departureHeadline(sim), /1 area would lose the person who did most of the work/);
});

test('simulateDeparture skips open handovers, drifting guides and unknown people', () => {
  const asked = AREAS.map((a) => (a.name === 'Refunds' ? { ...a, interviewStatus: 'asked' } : a));
  assert.deepEqual(simulateDeparture(asked, KOP.accountId, { now: NOW }).capturable, ['epic:SUP-64']);
  const drifting = AREAS.map((a) => (a.name === 'Escalations' ? { ...a, drift: { topics: [] } } : a));
  const esc = simulateDeparture(drifting, LERATO.accountId, { now: NOW }).areas.find((a) => a.name === 'Escalations');
  assert.notEqual(esc.outcome, 'cushioned');
  assert.match(esc.reason, /out of date with newer tickets/);
  assert.equal(simulateDeparture(AREAS, 'acc-nobody'), null);
  assert.match(departureHeadline(null), /not among the main contributors/);
});

test('matchPerson finds a person by full name, first name or part, and asks when unsure', () => {
  const people = [KOP, LERATO, SIPHO, { accountId: 'acc-2', displayName: 'Lerato Mokoena' }];
  assert.equal(matchPerson(people, 'kopano kheswa').match.accountId, KOP.accountId);
  assert.equal(matchPerson(people, 'Sipho').match.accountId, SIPHO.accountId);
  assert.equal(matchPerson(people, 'Kheswa').match.accountId, KOP.accountId);
  assert.equal(matchPerson(people, 'Lerato').candidates.length, 2);
  assert.equal(matchPerson(people, 'Nobody').match, null);
  assert.equal(matchPerson(people, '   ').match, null);
});

// ---------- living guides ----------

const GUIDE_DATE = daysAgo(5);
const adfText = (text) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const issue = (key, summary, { created = daysAgo(1), resolved = daysAgo(1), comments = [], assignee = KOP.accountId } = {}) => ({
  key,
  fields: {
    summary,
    created,
    resolutiondate: resolved,
    assignee: { accountId: assignee },
    comment: { comments: comments.map(([text, when = daysAgo(1), by = KOP.accountId]) => ({ body: adfText(text), created: when, author: { accountId: by } })) },
  },
});

const NEW_WORK = [
  issue('SUP-130', 'Currency conversion wrong in month-end report for 2000', { comments: [['Waited for the exchange rate file from treasury before running the export.']] }),
  issue('SUP-131', 'Add currency conversion to month-end report for 2037', { comments: [["Treasury sent the exchange rate file late, so I used last month's rates."]] }),
  issue('SUP-132', 'Currency conversion wrong in month-end report for 2074', { comments: [['The new dollar column needs the exchange rate file loaded into the pivot sheet first.']] }),
  issue('SUP-133', 'Add currency conversion to month-end report for 2111', { comments: [['Waited for the exchange rate file from treasury before running the export.']] }),
];
const OLD_WORK = [
  issue('SUP-70', 'Late data in month-end report for 1201', { created: daysAgo(60), resolved: daysAgo(59), comments: [['The export only works after the warehouse sync at 02:00.', daysAgo(59)]] }),
  // An old ticket with one new comment counts, but only for that comment.
  issue('SUP-71', 'Fix totals in month-end report for 1202', { created: daysAgo(50), resolved: daysAgo(49), comments: [['Cancelled orders filter.', daysAgo(49)], ['Pivot sheet moved to the shared folder.', daysAgo(1), LERATO.accountId]] }),
];

const GUIDE = buildGuidePage({
  areaName: 'Month-end report',
  projectKey: 'SUP',
  keyholderName: 'Kopano Kheswa',
  sections: {
    overview: 'The month-end report shows ticket volumes for finance.',
    steps: '1. Wait for the warehouse sync at 02:00.\n2. Run the export.\n3. Copy the pivot sheet into the shared folder.',
    exceptions: '- Leave cancelled orders out of the totals.',
  },
  savedAt: GUIDE_DATE,
  areaUrl: 'https://x.atlassian.net/browse/SUP-64',
  // The coverage box names topics the guide does NOT cover; drift must not count them as covered.
  coverage: { total: 3, coveredCount: 2, percent: 67, missing: [{ label: 'currency conversion' }] },
}).storageBody;

test('ticketsAfterGuide keeps only work newer than the guide', () => {
  const docs = ticketsAfterGuide([...OLD_WORK, ...NEW_WORK], GUIDE_DATE);
  assert.deepEqual(docs.map((d) => d.key), ['SUP-71', 'SUP-130', 'SUP-131', 'SUP-132', 'SUP-133']);
  const old = docs.find((d) => d.key === 'SUP-71');
  assert.equal(old.text, 'Pivot sheet moved to the shared folder.');
  assert.deepEqual(old.people, [LERATO.accountId]);
  assert.deepEqual(ticketsAfterGuide(NEW_WORK, 'not a date'), []);
});

test('guideTextForDrift drops the coverage box and the header', () => {
  const text = guideTextForDrift(GUIDE);
  assert.ok(text.includes('warehouse sync'));
  assert.ok(!text.toLowerCase().includes('currency conversion'), text);
  assert.ok(!text.includes('Written with Keyholder'));
  assert.ok(!stripKeyholderBoxes(GUIDE).includes('ac:structured-macro'));
});

test('detectDrift names the new topics the guide misses, with example tickets', () => {
  const drift = detectDrift({ guideStorage: GUIDE, guideDate: GUIDE_DATE, issues: [...OLD_WORK, ...NEW_WORK], projectKey: 'SUP', areaName: 'Month-end report' });
  assert.ok(drift, 'drift expected');
  const labels = drift.topics.map((t) => t.label);
  assert.ok(labels.some((l) => l.includes('exchange rate file')), labels.join(', '));
  assert.ok(labels.some((l) => l.includes('currency conversion')), labels.join(', '));
  assert.ok(!labels.some((l) => /pivot|warehouse/.test(l)), 'topics the guide covers are not drift');
  assert.equal(drift.newTicketCount, 5);
  assert.equal(drift.people[0], KOP.accountId);
  assert.ok(drift.topics.every((t) => t.exampleTickets.length >= 2 && t.ticketCount >= 2));
});

test('detectDrift stays quiet when the guide covers the new work or there is too little of it', () => {
  const covered = GUIDE.replace('Run the export.', 'Load the exchange rate file from treasury, check the currency conversion, then run the export.');
  assert.equal(detectDrift({ guideStorage: covered, guideDate: GUIDE_DATE, issues: NEW_WORK, projectKey: 'SUP', areaName: 'Month-end report' }), null);
  assert.equal(detectDrift({ guideStorage: GUIDE, guideDate: GUIDE_DATE, issues: NEW_WORK.slice(0, 2), projectKey: 'SUP', areaName: 'Month-end report' }), null);
  assert.equal(detectDrift({ guideStorage: GUIDE, guideDate: GUIDE_DATE, issues: OLD_WORK, projectKey: 'SUP', areaName: 'Month-end report' }), null);
});

test('applyDrift turns a covered area into some risk and points at the guide writer', () => {
  const drift = detectDrift({ guideStorage: GUIDE, guideDate: GUIDE_DATE, issues: NEW_WORK, projectKey: 'SUP', areaName: 'Month-end report' });
  const area = { level: 'green', reason: 'A handover guide was written 5 days ago.', guideDate: GUIDE_DATE, keyholderAccountId: null, contributors: [contrib(LERATO, 30, 60), contrib(KOP, 30, 60)] };
  const out = applyDrift(area, drift, { guideKeyholderId: KOP.accountId, now: NOW });
  assert.equal(out.level, 'amber');
  assert.equal(out.keyholderAccountId, KOP.accountId);
  assert.match(out.reason, /5 days old, but 4 newer tickets keep mentioning ".+" and ".+", which the guide does not cover/);
  // Without a known guide writer, the person most active in the newer tickets is asked.
  assert.equal(applyDrift(area, drift, { now: NOW }).keyholderAccountId, KOP.accountId);
  // An area already at risk keeps its level and reason, and just carries the drift details.
  const red = applyDrift({ ...area, level: 'red', reason: 'r' }, drift, { now: NOW });
  assert.equal(red.level, 'red');
  assert.equal(red.reason, 'r');
  assert.ok(red.drift);
  assert.equal(applyDrift(area, null).drift, null);
  assert.equal(applyDrift(area, null).level, 'green');
});

// ---------- page helpers ----------

test('score card helpers: band, trend line and change', () => {
  assert.equal(scoreBand(null).word, 'No data yet');
  assert.equal(scoreBand(12).word, 'Fragile');
  assert.equal(scoreBand(40).word, 'Building');
  assert.equal(scoreBand(70).tone, 'green');
  assert.equal(sparkline([50]), null);
  const line = sparkline([0, 100], { width: 100, height: 20, pad: 0 });
  assert.equal(line.line, '0,20 100,0');
  assert.deepEqual(line.last, { x: 100, y: 0 });
  assert.equal(scoreDelta([{ score: 17 }, { score: 33 }]), 16);
  assert.equal(scoreDelta([{ score: 17 }]), null);
});
