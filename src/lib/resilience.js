// Pure maths for the project-wide view: the resilience score, its history, and the
// "What if someone left?" simulation. No API calls, so all of it is unit tested.

import { THRESHOLDS, daysBetween } from '../scan/score.js';

// How much each level counts towards the score: covered work counts fully, some risk counts
// half, high risk not at all. Areas with too little activity are left out.
export const LEVEL_WEIGHT = Object.freeze({ green: 1, amber: 0.5, red: 0 });
export const HISTORY_LIMIT = 26; // about six months of weekly scans

// A person counts as "most of the work" in an area from this share up.
const MOST_OF_IT = 0.5;
// If everyone left behind did less than this share of an area's work together, the know-how goes with the person.
const LEFT_BEHIND_FLOOR = 0.3;

const round = (n) => Math.round(n * 100) / 100;

/**
 * Resilience score, 0 to 100: the share of the project's recent work that sits in areas that
 * would carry on without any one person (covered by a guide or shared), weighted by how much
 * work each area has. Returns { score, counts, totalPoints } where score is null when no
 * area has enough activity.
 */
export function resilienceScore(areas) {
  const counts = { red: 0, amber: 0, green: 0, none: 0 };
  let weighted = 0;
  let total = 0;
  for (const area of areas || []) {
    const level = Object.hasOwn(counts, area?.level) ? area.level : 'none';
    counts[level] += 1;
    if (level === 'none') continue;
    const points = Math.max(0, Number(area.totalPoints) || 0);
    weighted += points * LEVEL_WEIGHT[level];
    total += points;
  }
  return { score: total > 0 ? Math.round((weighted / total) * 100) : null, counts, totalPoints: total };
}

/** Adds a point to the score history (newest last), merging points less than a minute apart, capped at HISTORY_LIMIT. */
export function appendHistory(history, entry, limit = HISTORY_LIMIT) {
  const list = Array.isArray(history) ? history.filter((h) => h && Number.isFinite(Date.parse(h.at))) : [];
  if (entry.score === null || entry.score === undefined) return list.slice(-limit);
  const last = list[list.length - 1];
  if (last && Math.abs(Date.parse(entry.at) - Date.parse(last.at)) < 60 * 1000) list.pop();
  list.push({
    at: entry.at,
    score: entry.score,
    red: entry.counts?.red || 0,
    amber: entry.counts?.amber || 0,
    green: entry.counts?.green || 0,
    trigger: entry.trigger || 'scan',
  });
  return list.slice(-limit);
}

/** Everyone who appears among the top contributors of any scanned area, with how many areas they appear in. */
export function peopleInAreas(areas) {
  const people = new Map();
  for (const area of areas || []) {
    for (const c of area?.contributors || []) {
      if (!c?.accountId) continue;
      const p = people.get(c.accountId) || { accountId: c.accountId, displayName: c.displayName || 'Unknown user', areaCount: 0, keyholderOf: 0 };
      p.areaCount += 1;
      if (area.keyholderAccountId === c.accountId) p.keyholderOf += 1;
      people.set(c.accountId, p);
    }
  }
  return [...people.values()].sort((a, b) => b.keyholderOf - a.keyholderOf || b.areaCount - a.areaCount || a.displayName.localeCompare(b.displayName));
}

const OUTCOME_ORDER = Object.freeze({ stranded: 0, exposed: 1, cushioned: 2, fine: 3 });

function hasFreshGuide(area, now) {
  if (!area.guideDate || area.drift) return false;
  const age = daysBetween(area.guideDate, now);
  return age !== null && age <= THRESHOLDS.guideFreshDays;
}

const pct = (share) => `${Math.round(share * 100)}%`;

/** Level an area would have once the person is gone, never better than it is today. */
function levelAfter(area, theirShare, fresh) {
  if (fresh || area.level === 'none') return area.level;
  const leftBehind = 1 - theirShare;
  let after = 'green';
  if (leftBehind < LEFT_BEHIND_FLOOR) after = 'red';
  else if (leftBehind < MOST_OF_IT) after = 'amber';
  return LEVEL_WEIGHT[after] < LEVEL_WEIGHT[area.level] ? after : area.level;
}

/**
 * What would happen to each area if this person left tomorrow.
 * Returns null when the person is not a top contributor anywhere. Otherwise:
 * {
 *   accountId, displayName,
 *   shareOfAllWork,                 their share of all tracked work in the project (0..1)
 *   areas: [{ areaId, name, outcome, theirShare, nextPerson, nextShare, reason, levelNow, levelAfter, canCapture }],
 *   counts: { stranded, exposed, cushioned, fine },
 *   scoreNow, scoreAfter,           resilience score today and once they are gone
 *   capturable: [areaId]            areas where they are the keyholder and no handover is open
 * }
 * Outcomes: stranded (no up-to-date guide and everyone else together did under 30% of the work),
 * exposed (no up-to-date guide and they did more than half), cushioned (an up-to-date guide exists),
 * fine (the work is shared).
 */
export function simulateDeparture(areas, accountId, { now = new Date() } = {}) {
  const list = (areas || []).filter(Boolean);
  let displayName = null;
  let theirPointsAll = 0;
  let pointsAll = 0;
  const rows = [];
  const afterAreas = [];

  for (const area of list) {
    const total = Number(area.totalPoints) || 0;
    if (area.level !== 'none') pointsAll += total;
    const me = (area.contributors || []).find((c) => c.accountId === accountId);
    // Areas with too little activity to judge are left out, as they are from the score.
    if (!me || total <= 0 || area.level === 'none') {
      afterAreas.push(area);
      continue;
    }
    displayName = displayName || me.displayName || 'Unknown user';
    if (area.level !== 'none') theirPointsAll += me.points || 0;
    const theirShare = Math.min(1, (me.points || 0) / total);
    const next = (area.contributors || []).filter((c) => c.accountId !== accountId).sort((a, b) => (b.points || 0) - (a.points || 0))[0] || null;
    const nextShare = next ? (next.points || 0) / total : 0;
    const fresh = hasFreshGuide(area, now);

    let outcome;
    let reason;
    const guideAge = area.guideDate ? daysBetween(area.guideDate, now) : null;
    const guideNote = !area.guideDate
      ? 'there is no handover guide'
      : area.drift
        ? 'the handover guide is out of date with newer tickets'
        : `the handover guide is ${guideAge} days old`;
    if (fresh) {
      outcome = 'cushioned';
      const age = daysBetween(area.guideDate, now);
      reason = `A handover guide from ${age === 0 ? 'today' : `${age} days ago`} keeps this going.`;
    } else if (1 - theirShare < LEFT_BEHIND_FLOOR) {
      outcome = 'stranded';
      reason = next
        ? `They did ${pct(theirShare)} of the work. The next person, ${next.displayName}, did ${pct(nextShare)}, and ${guideNote}.`
        : `They did all of the work, and ${guideNote}.`;
    } else if (theirShare > MOST_OF_IT) {
      outcome = 'exposed';
      reason = next
        ? `They did ${pct(theirShare)} of the work and ${next.displayName} did ${pct(nextShare)}, and ${guideNote}.`
        : `They did ${pct(theirShare)} of the work, and ${guideNote}.`;
    } else {
      outcome = 'fine';
      reason = `They did ${pct(theirShare)} of the work; others know it too.`;
    }

    const after = levelAfter(area, theirShare, fresh);
    afterAreas.push({ ...area, level: after });
    const open = area.interviewStatus === 'asked' || area.interviewStatus === 'in_progress';
    rows.push({
      areaId: area.id,
      name: area.name,
      outcome,
      theirShare: round(theirShare),
      nextPerson: next?.displayName || null,
      nextShare: round(nextShare),
      reason,
      levelNow: area.level,
      levelAfter: after,
      guideUrl: area.guideUrl || null,
      interviewStatus: area.interviewStatus || null,
      canCapture: area.keyholderAccountId === accountId && (area.level === 'red' || area.level === 'amber') && !open,
    });
  }

  if (!rows.length) return null;
  rows.sort((a, b) => OUTCOME_ORDER[a.outcome] - OUTCOME_ORDER[b.outcome] || b.theirShare - a.theirShare || String(a.name).localeCompare(String(b.name)));
  const counts = { stranded: 0, exposed: 0, cushioned: 0, fine: 0 };
  rows.forEach((r) => {
    counts[r.outcome] += 1;
  });
  return {
    accountId,
    displayName,
    shareOfAllWork: pointsAll > 0 ? round(theirPointsAll / pointsAll) : 0,
    areas: rows,
    counts,
    scoreNow: resilienceScore(list).score,
    scoreAfter: resilienceScore(afterAreas).score,
    capturable: rows.filter((r) => r.canCapture).map((r) => r.areaId),
  };
}

/** One plain sentence that sums up a simulation, for the page and the agent. */
export function departureHeadline(sim) {
  if (!sim) return 'This person is not among the main contributors to any area in the latest scan.';
  const parts = [];
  const atRisk = sim.counts.stranded + sim.counts.exposed;
  if (sim.counts.stranded) {
    parts.push(`${sim.counts.stranded} area${sim.counts.stranded === 1 ? '' : 's'} would be left with no up-to-date guide and nobody else who did even 30% of the work`);
  }
  if (sim.counts.exposed) {
    const n = sim.counts.exposed;
    parts.push(`${n}${sim.counts.stranded ? ' more' : ` area${n === 1 ? '' : 's'}`} would lose the person who did most of the work`);
  }
  const lead = `${sim.displayName} did ${pct(sim.shareOfAllWork)} of the tracked work in this project.`;
  if (!atRisk) return `${lead} Every area they work in is shared or has an up-to-date guide.`;
  const scoreNote = sim.scoreNow !== null && sim.scoreAfter !== null && sim.scoreAfter < sim.scoreNow
    ? ` The resilience score would drop from ${sim.scoreNow} to ${sim.scoreAfter}.`
    : '';
  return `${lead} If they left tomorrow, ${parts.join(', and ')}.${scoreNote}`;
}
