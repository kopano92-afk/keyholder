import React from 'react';
import { scoreBand, sparkline, scoreDelta } from '../score.js';

/**
 * The project's resilience score: how much of the recent work would carry on if any one person
 * were away. Shows the number, a word, the change since the last check and a small trend line.
 */
export default function ResilienceCard({ resilience }) {
  if (!resilience) return null;
  const { score, counts = {}, history = [] } = resilience;
  const band = scoreBand(score);
  const delta = scoreDelta(history);
  const trend = sparkline(history.map((h) => h.score));
  const latest = history[history.length - 1];
  return (
    <section className={`kh-card kh-score kh-score-${band.tone}`} aria-label="Resilience score">
      <div className="kh-score-main">
        <div className="kh-score-number">
          {score === null ? '–' : score}
          <span className="kh-score-out">/100</span>
        </div>
        <div>
          <div className="kh-score-title">Resilience score: {band.word}</div>
          <div className="kh-small kh-muted">
            How much of the last scan's work would carry on if any one person were away. Covered areas count fully, some risk counts half,
            high risk counts nothing, weighted by how much work each area has.
          </div>
          <div className="kh-small kh-score-counts">
            {counts.red || 0} high risk · {counts.amber || 0} some risk · {counts.green || 0} covered
          </div>
        </div>
      </div>
      {trend && (
        <div className="kh-score-trend">
          <svg width="160" height="40" viewBox="0 0 160 40" role="img" aria-label={`Score over the last ${history.length} checks`}>
            <polyline points={trend.line} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
            <circle cx={trend.last.x} cy={trend.last.y} r="3" fill="currentColor" />
          </svg>
          {delta !== null && delta !== 0 && (
            <div className={`kh-small kh-delta ${delta > 0 ? 'kh-delta-up' : 'kh-delta-down'}`}>
              {delta > 0 ? '▲ +' : '▼ '}
              {delta} since the last {history[history.length - 2]?.trigger === 'guide' ? 'saved guide' : 'check'}
              {latest?.trigger === 'guide' ? ' (a guide was saved)' : ''}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
