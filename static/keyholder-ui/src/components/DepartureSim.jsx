import React, { useState } from 'react';
import RiskBadge from './RiskBadge.jsx';
import { simulateDeparture, captureAll } from '../api.js';
import { OUTCOME_LABEL } from '../score.js';

const pct = (share) => `${Math.round((share || 0) * 100)}%`;

function Outcome({ outcome }) {
  const info = OUTCOME_LABEL[outcome] || OUTCOME_LABEL.fine;
  return (
    <span className={`kh-badge kh-badge-${info.tone}`}>
      <span aria-hidden="true">{info.symbol}</span> {info.label}
    </span>
  );
}

/**
 * "What if someone left?": pick a person, see which areas would be left without anyone who
 * knows the work or an up-to-date guide, and ask for every missing handover in one click.
 */
export default function DepartureSim({ people, onChanged, onOpenLink }) {
  const [accountId, setAccountId] = useState('');
  const [state, setState] = useState({ loading: false, result: null, error: null });
  const [capture, setCapture] = useState({ working: false, message: null });

  if (!people?.length) return null;

  const run = async (id = accountId) => {
    if (!id) return;
    setCapture({ working: false, message: null });
    setState({ loading: true, result: null, error: null });
    try {
      setState({ loading: false, result: await simulateDeparture(id), error: null });
    } catch (e) {
      setState({ loading: false, result: null, error: e.message });
    }
  };

  const captureEverything = async () => {
    setCapture({ working: true, message: null });
    try {
      const { created, skipped } = await captureAll(accountId);
      const parts = [];
      if (created.length) parts.push(`Asked for ${created.length} handover${created.length === 1 ? '' : 's'}: ${created.map((c) => c.taskKey).join(', ')}.`);
      if (skipped.length) parts.push(`${skipped.length} skipped: ${skipped.map((s) => `${s.areaName} (${s.reason})`).join('; ')}`);
      setCapture({ working: false, message: parts.join(' ') });
      await onChanged();
      await run(accountId);
      setCapture({ working: false, message: parts.join(' ') });
    } catch (e) {
      setCapture({ working: false, message: e.message });
    }
  };

  const result = state.result;
  return (
    <section className="kh-card">
      <h2>What if someone left?</h2>
      <p className="kh-muted">
        Pick a person to see what their team would lose if they left tomorrow, went on leave or moved team. Nothing changes until you
        click Capture all.
      </p>
      <div className="kh-ask">
        <label className="kh-visually-hidden" htmlFor="kh-person">
          Person
        </label>
        <select
          id="kh-person"
          className="kh-select"
          value={accountId}
          onChange={(e) => {
            setAccountId(e.target.value);
            setState({ loading: false, result: null, error: null });
          }}
        >
          <option value="">Choose a person…</option>
          {people.map((p) => (
            <option key={p.accountId} value={p.accountId}>
              {p.displayName}
              {p.keyholderOf ? ` (keyholder of ${p.keyholderOf})` : ''}
            </option>
          ))}
        </select>
        <button className="kh-button kh-primary" onClick={() => run()} disabled={!accountId || state.loading}>
          {state.loading ? 'Working it out…' : 'Simulate'}
        </button>
      </div>
      {state.error && <p className="kh-error-text">{state.error}</p>}

      {result && (
        <div className="kh-sim">
          <p className="kh-sim-headline" role="status">
            {result.headline}
          </p>
          {result.scoreNow !== null && result.scoreAfter !== null && (
            <p className="kh-sim-score">
              Resilience score <strong>{result.scoreNow}</strong> → <strong className={result.scoreAfter < result.scoreNow ? 'kh-error-text' : ''}>{result.scoreAfter}</strong>{' '}
              if they left
            </p>
          )}
          <div className="kh-table-wrap">
            <table className="kh-table">
              <thead>
                <tr>
                  <th scope="col">Area</th>
                  <th scope="col">If they left</th>
                  <th scope="col">Their share</th>
                  <th scope="col">Next person</th>
                  <th scope="col">Why</th>
                  <th scope="col">Risk after</th>
                </tr>
              </thead>
              <tbody>
                {result.areas.map((a) => (
                  <tr key={a.areaId}>
                    <td>
                      <strong>{a.name}</strong>
                      {a.guideUrl && (
                        <div>
                          <button className="kh-link kh-small" onClick={() => onOpenLink(a.guideUrl)}>
                            Open guide
                          </button>
                        </div>
                      )}
                    </td>
                    <td>
                      <Outcome outcome={a.outcome} />
                    </td>
                    <td>{pct(a.theirShare)}</td>
                    <td>{a.nextPerson ? `${a.nextPerson} (${pct(a.nextShare)})` : <span className="kh-muted">Nobody</span>}</td>
                    <td className="kh-reason">{a.reason}</td>
                    <td>
                      <RiskBadge level={a.levelAfter} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {result.capturable.length > 0 ? (
            <p>
              <button className="kh-button kh-primary" onClick={captureEverything} disabled={capture.working}>
                {capture.working ? 'Asking…' : `Capture all ${result.capturable.length}`}
              </button>{' '}
              <span className="kh-small kh-muted">Creates one handover task per area for {result.displayName}, assigned to them.</span>
            </p>
          ) : (
            <p className="kh-small kh-muted">Every area where {result.displayName} is the keyholder is covered or already asked.</p>
          )}
          {capture.message && <p className="kh-notice">{capture.message}</p>}
        </div>
      )}
    </section>
  );
}
