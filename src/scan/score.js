// Pure risk scoring. No API calls, so it can be unit tested.

export const POINTS = Object.freeze({ resolved: 3, comment: 1, page: 2 });

export const THRESHOLDS = Object.freeze({
  red: 0.7, // top share at or above this, with no fresh guide, is red
  amber: 0.5, // top share at or above this is amber
  guideFreshDays: 90, // a guide younger than this covers the area
  coverage: 0.8, // "people needed" counts contributors until this share of points is covered
  minPoints: 6, // below this the area has too little activity to judge
});

const DAY_MS = 24 * 60 * 60 * 1000;
const TOP_CONTRIBUTORS = 5;

/**
 * contributions: [{ areaId, accountId, kind: 'resolved' | 'comment' | 'page' }]
 * Returns Map<areaId, Map<accountId, points>>.
 */
export function tallyContributions(contributions) {
  const tallies = new Map();
  for (const { areaId, accountId, kind } of contributions) {
    const points = POINTS[kind];
    if (!areaId || !accountId || !points) continue;
    if (!tallies.has(areaId)) tallies.set(areaId, new Map());
    const tally = tallies.get(areaId);
    tally.set(accountId, (tally.get(accountId) || 0) + points);
  }
  return tallies;
}

/** How many of the biggest contributors together cover `coverage` of the points. */
export function peopleToCover(sortedPoints, total, coverage = THRESHOLDS.coverage) {
  if (total <= 0) return 0;
  let covered = 0;
  for (let i = 0; i < sortedPoints.length; i += 1) {
    covered += sortedPoints[i];
    if (covered / total >= coverage - 1e-9) return i + 1;
  }
  return sortedPoints.length;
}

export function daysBetween(fromIso, now) {
  const from = Date.parse(fromIso);
  if (!Number.isFinite(from)) return null;
  return Math.floor((now.getTime() - from) / DAY_MS);
}

const percent = (share) => `${Math.round(share * 100)}%`;

/**
 * Decides the risk level and a plain-words reason.
 * guideAgeDays is null when there is no guide.
 */
export function riskLevel({ topShare, totalPoints, guideAgeDays, windowDays }, thresholds = THRESHOLDS) {
  const hasFreshGuide = guideAgeDays !== null && guideAgeDays <= thresholds.guideFreshDays;
  if (hasFreshGuide) {
    return { level: 'green', reason: `A handover guide was written ${guideAgeDays === 0 ? 'today' : `${guideAgeDays} days ago`}.` };
  }
  if (totalPoints < thresholds.minPoints) {
    return { level: 'none', reason: `Too little activity in the last ${windowDays} days to judge.` };
  }
  const guideNote = guideAgeDays === null ? 'there is no handover guide' : `the handover guide is ${guideAgeDays} days old`;
  if (topShare >= thresholds.red) {
    return { level: 'red', reason: `One person did ${percent(topShare)} of the work in the last ${windowDays} days, and ${guideNote}.` };
  }
  if (topShare >= thresholds.amber) {
    return { level: 'amber', reason: `One person did ${percent(topShare)} of the work in the last ${windowDays} days, and ${guideNote}.` };
  }
  if (guideAgeDays !== null) {
    return { level: 'amber', reason: `The work is shared, but the handover guide is ${guideAgeDays} days old.` };
  }
  return { level: 'green', reason: `The work is shared: no one did more than ${percent(topShare)} of it.` };
}

/**
 * Builds the stored summary for one area from its tally.
 * tally: Map<accountId, points>. guideDate: ISO string or null.
 */
export function summariseArea(tally, { guideDate = null, now = new Date(), windowDays = 180, thresholds = THRESHOLDS } = {}) {
  const ranked = [...(tally || new Map()).entries()]
    .filter(([, points]) => points > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const totalPoints = ranked.reduce((sum, [, points]) => sum + points, 0);
  const topShare = totalPoints > 0 ? ranked[0][1] / totalPoints : 0;
  const guideAgeDays = guideDate ? daysBetween(guideDate, now) : null;
  const { level, reason } = riskLevel({ topShare, totalPoints, guideAgeDays, windowDays }, thresholds);
  const contributors = ranked.slice(0, TOP_CONTRIBUTORS).map(([accountId, points]) => ({
    accountId,
    points,
    share: Math.round((points / totalPoints) * 100) / 100,
  }));
  return {
    totalPoints,
    topShare: Math.round(topShare * 100) / 100,
    peopleNeeded: peopleToCover(ranked.map(([, points]) => points), totalPoints, thresholds.coverage),
    contributors,
    level,
    reason,
    keyholderAccountId: level === 'red' || level === 'amber' ? contributors[0]?.accountId || null : null,
  };
}

/** Re-scores a stored area after its guide changes, without a new scan. */
export function rescoreWithGuide(area, guideDate, now = new Date(), thresholds = THRESHOLDS) {
  const guideAgeDays = guideDate ? daysBetween(guideDate, now) : null;
  const { level, reason } = riskLevel(
    { topShare: area.topShare || 0, totalPoints: area.totalPoints || 0, guideAgeDays, windowDays: area.windowDays || 180 },
    thresholds,
  );
  return {
    ...area,
    guideDate,
    level,
    reason,
    keyholderAccountId: level === 'red' || level === 'amber' ? area.contributors?.[0]?.accountId || null : null,
  };
}

/** Sort order for the page and the agent: red, amber, green, then not enough data. */
export const LEVEL_ORDER = Object.freeze({ red: 0, amber: 1, green: 2, none: 3 });

export function sortAreas(areas) {
  return [...areas].sort(
    (a, b) => (LEVEL_ORDER[a.level] ?? 9) - (LEVEL_ORDER[b.level] ?? 9) || (b.topShare || 0) - (a.topShare || 0) || String(a.name).localeCompare(String(b.name)),
  );
}
