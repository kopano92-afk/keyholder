// Rovo and MCP action (GET): "What if this person left tomorrow?" for one Jira project.
// Project admins only, like the risk list. Uses the latest scan, changes nothing.

import { rovoAction, projectInput } from './common.js';
import { listAreas, getScan } from '../lib/storage.js';
import { requireProjectAdmin } from '../lib/permissions.js';
import { projectKeyOf, textOf } from '../lib/validate.js';
import { peopleInAreas, simulateDeparture, departureHeadline } from '../lib/resilience.js';

const fold = (s) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Finds the person the agent means among the people in the scan, by name.
 * Exact name first, then a name that starts with it, then a name that contains it.
 * Returns { match } or { candidates } when the name fits more than one person or nobody.
 */
export function matchPerson(people, name) {
  const wanted = fold(name);
  if (!wanted) return { match: null, candidates: [] };
  for (const test of [(n) => n === wanted, (n) => n.startsWith(wanted), (n) => n.split(' ').some((part) => part === wanted), (n) => n.includes(wanted)]) {
    const hits = people.filter((p) => test(fold(p.displayName)));
    if (hits.length === 1) return { match: hits[0], candidates: [] };
    if (hits.length > 1) return { match: null, candidates: hits };
  }
  return { match: null, candidates: [] };
}

export const handler = rovoAction('simulate-departure', async (payload) => {
  const projectKey = projectKeyOf(projectInput(payload));
  await requireProjectAdmin(projectKey);
  const person = textOf(payload.person, 100);
  if (!person) return { ok: false, message: 'Say whose departure to simulate, by name.' };

  const [areas, scan] = await Promise.all([listAreas(projectKey), getScan(projectKey)]);
  if (!areas.length) return { ok: false, message: `There is no scan of ${projectKey} yet. A project admin can click Scan now on the Keyholder page.` };
  const people = peopleInAreas(areas);
  const { match, candidates } = matchPerson(people, person);
  if (!match) {
    return {
      ok: false,
      message: candidates.length
        ? `More than one person matches "${person}". Ask which one: ${candidates.slice(0, 5).map((p) => p.displayName).join(', ')}.`
        : `Nobody called "${person}" is among the main contributors in the latest scan of ${projectKey}.`,
    };
  }

  const sim = simulateDeparture(areas, match.accountId);
  return {
    ok: true,
    projectKey,
    lastScan: scan.finishedAt || null,
    person: sim.displayName,
    headline: departureHeadline(sim),
    shareOfAllWork: sim.shareOfAllWork,
    resilienceScoreNow: sim.scoreNow,
    resilienceScoreIfTheyLeft: sim.scoreAfter,
    areas: sim.areas.slice(0, 15).map((a) => ({
      area: a.name,
      areaId: a.areaId,
      outcome: a.outcome,
      theirShare: a.theirShare,
      nextPerson: a.nextPerson,
      nextShare: a.nextShare,
      reason: a.reason,
      handover: a.interviewStatus || (a.canCapture ? 'not requested' : null),
    })),
    areasToCapture: sim.capturable.length,
    note:
      'Outcomes: stranded = no up-to-date guide and everyone else together did under 30% of the work; exposed = they did more than half and there is no up-to-date guide; ' +
      'cushioned = an up-to-date guide exists; fine = the work is shared. Describe areas only with these facts. This is about where know-how sits, never a judgement of the person. ' +
      (sim.capturable.length ? 'Say the admin can click Capture all for this person in "What if someone left?" on the Keyholder page to ask for every handover at once.' : ''),
  };
});
