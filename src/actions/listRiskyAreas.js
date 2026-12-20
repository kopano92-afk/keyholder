// Rovo action (GET): red and amber areas from the latest scan, for project admins only.

import { rovoAction, projectInput } from './common.js';
import { listAreas, getScan } from '../lib/storage.js';
import { requireProjectAdmin } from '../lib/permissions.js';
import { projectKeyOf } from '../lib/validate.js';
import { sortAreas } from '../scan/score.js';
import { resilienceScore } from '../lib/resilience.js';

export const handler = rovoAction('list-risky-areas', async (payload) => {
  const projectKey = projectKeyOf(projectInput(payload));
  await requireProjectAdmin(projectKey);
  const [areas, scan] = await Promise.all([listAreas(projectKey), getScan(projectKey)]);
  const risky = sortAreas(areas)
    .filter((area) => area.level === 'red' || area.level === 'amber')
    .slice(0, 20)
    .map((area) => ({
      areaId: area.id,
      name: area.name,
      level: area.level,
      reason: area.reason,
      keyholder: area.contributors?.find((c) => c.accountId === area.keyholderAccountId)?.displayName || null,
      peopleNeeded: area.peopleNeeded,
      interviewStatus: area.interviewStatus || 'not requested',
      captureTask: area.captureTaskKey || null,
      guideUrl: area.guideUrl || null,
      guideOutOfDateWith: area.drift ? area.drift.topics.map((t) => t.label) : [],
    }));
  return {
    ok: true,
    projectKey,
    lastScan: scan.finishedAt || null,
    scanStatus: scan.status,
    resilienceScore: resilienceScore(areas).score,
    riskyAreas: risky,
    note: risky.length
      ? 'Describe each area only by its name, level and reason as given here. Do not add what the area does or how important it is. ' +
        'guideOutOfDateWith lists topics from newer tickets that the saved guide does not cover; Capture on that area asks for a short update interview.'
      : 'No red or amber areas in the latest scan.',
  };
});
