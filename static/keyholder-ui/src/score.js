// Pure helpers for the resilience score card, kept apart from React so they are unit tested.

/** A word and a tone for a score, so the number reads without colour too. */
export function scoreBand(score) {
  if (score === null || score === undefined) return { word: 'No data yet', tone: 'none' };
  if (score >= 70) return { word: 'Resilient', tone: 'green' };
  if (score >= 40) return { word: 'Building', tone: 'amber' };
  return { word: 'Fragile', tone: 'red' };
}

/**
 * SVG points for a small trend line. values: numbers 0..100, oldest first.
 * Returns { line: "x,y x,y ...", last: { x, y } } or null with fewer than two values.
 */
export function sparkline(values, { width = 160, height = 40, pad = 4 } = {}) {
  const v = (values || []).filter((n) => Number.isFinite(n));
  if (v.length < 2) return null;
  const step = (width - pad * 2) / (v.length - 1);
  const y = (n) => pad + (height - pad * 2) * (1 - Math.min(100, Math.max(0, n)) / 100);
  const pts = v.map((n, i) => ({ x: Math.round((pad + i * step) * 10) / 10, y: Math.round(y(n) * 10) / 10 }));
  return { line: pts.map((p) => `${p.x},${p.y}`).join(' '), last: pts[pts.length - 1] };
}

/** Change against the previous point in the history, or null. */
export function scoreDelta(history) {
  const h = (history || []).filter((p) => Number.isFinite(p?.score));
  if (h.length < 2) return null;
  return h[h.length - 1].score - h[h.length - 2].score;
}

export const OUTCOME_LABEL = Object.freeze({
  stranded: { label: 'Stranded', symbol: '▲', tone: 'red' },
  exposed: { label: 'Exposed', symbol: '◆', tone: 'amber' },
  cushioned: { label: 'Has a guide', symbol: '●', tone: 'green' },
  fine: { label: 'Shared', symbol: '●', tone: 'green' },
});
