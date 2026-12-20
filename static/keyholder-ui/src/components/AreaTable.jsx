import React, { useState } from 'react';
import RiskBadge from './RiskBadge.jsx';
import CaptureButton from './CaptureButton.jsx';
import { suggestBackup } from '../api.js';

const TYPE_LABEL = { epic: 'Epic', component: 'Component', label: 'Label' };

/** How much of what keeps coming up in the keyholder's tickets the saved guide covers. */
function Coverage({ coverage }) {
  if (!coverage || !coverage.total) return null;
  const missing = coverage.missing || [];
  return (
    <div className="kh-small kh-muted" title={missing.length ? `Not covered: ${missing.join(', ')}` : 'Every recurring topic is covered'}>
      Covers {coverage.coveredCount} of {coverage.total} ticket topics
    </div>
  );
}

/** Newer tickets keep mentioning topics the saved guide never covers. */
function Drift({ drift }) {
  if (!drift?.topics?.length) return null;
  return (
    <div className="kh-drift kh-small">
      <strong>Guide out of date.</strong> {drift.newTicketCount} newer tickets mention{' '}
      {drift.topics.map((t, i) => (
        <span key={t.label}>
          {i > 0 ? (i === drift.topics.length - 1 ? ' and ' : ', ') : ''}"{t.label}" ({t.exampleTickets.join(', ')})
        </span>
      ))}
      .
    </div>
  );
}

function Backup({ area }) {
  const [state, setState] = useState({ loading: false, result: null, error: null });
  if (area.level !== 'red' && area.level !== 'amber') return null;

  const ask = async () => {
    setState({ loading: true, result: null, error: null });
    try {
      setState({ loading: false, result: await suggestBackup(area.id), error: null });
    } catch (e) {
      setState({ loading: false, result: null, error: e.message });
    }
  };

  if (state.result) {
    const { person, note, source } = state.result;
    return (
      <span className="kh-small">
        {person ? <strong>{person.displayName}</strong> : 'No backup found'}
        {note ? `: ${note}` : ''}
        {source === 'teamwork-graph' ? ' (from the Teamwork Graph)' : ''}
      </span>
    );
  }
  return (
    <span>
      <button className="kh-button kh-subtle" onClick={ask} disabled={state.loading}>
        {state.loading ? 'Looking…' : 'Suggest a backup'}
      </button>
      {state.error && <span className="kh-small kh-error-text"> {state.error}</span>}
    </span>
  );
}

export default function AreaTable({ areas, myAreaIds, onChanged, onStartInterview, onOpenLink, busyArea, siteUrl }) {
  if (!areas.length) {
    return (
      <section className="kh-card">
        <p>No areas yet. Click Scan now to look at this project's epics, components and labels.</p>
      </section>
    );
  }
  const counts = areas.reduce((acc, a) => ({ ...acc, [a.level]: (acc[a.level] || 0) + 1 }), {});

  return (
    <section className="kh-card">
      <h2>Areas</h2>
      <p className="kh-muted">
        {counts.red || 0} high risk, {counts.amber || 0} some risk, {counts.green || 0} covered, {counts.none || 0} with too little activity.
        {areas.some((a) => a.drift) ? ' Out-of-date guides are checked against the tickets that came after them. ' : ' '}
        Names are shown only for areas at risk, and only to project admins.
      </p>
      <div className="kh-table-wrap">
        <table className="kh-table">
          <thead>
            <tr>
              <th scope="col">Area</th>
              <th scope="col">Risk</th>
              <th scope="col">Why</th>
              <th scope="col">Keyholder</th>
              <th scope="col">People who know it</th>
              <th scope="col">Guide</th>
              <th scope="col">Handover</th>
            </tr>
          </thead>
          <tbody>
            {areas.map((area) => {
              const keyholder = area.contributors?.find((c) => c.accountId === area.keyholderAccountId);
              return (
                <tr key={area.id}>
                  <td>
                    <strong>{area.name}</strong>
                    <div className="kh-small kh-muted">{TYPE_LABEL[area.type] || area.type}</div>
                  </td>
                  <td>
                    <RiskBadge level={area.level} />
                  </td>
                  <td className="kh-reason">
                    {area.reason}
                    <Drift drift={area.drift} />
                  </td>
                  <td>
                    {keyholder ? (
                      <>
                        {keyholder.displayName}
                        <div className="kh-small kh-muted">{Math.round(keyholder.share * 100)}% of the work</div>
                      </>
                    ) : (
                      <span className="kh-muted">None</span>
                    )}
                  </td>
                  <td>{area.peopleNeeded || 0}</td>
                  <td>
                    {area.guideUrl ? (
                      <>
                        <button className="kh-link" onClick={() => onOpenLink(area.guideUrl)}>
                          Open guide
                        </button>
                        <Coverage coverage={area.guideCoverage} />
                      </>
                    ) : (
                      <span className="kh-muted">None</span>
                    )}
                  </td>
                  <td className="kh-stack">
                    <CaptureButton
                      area={area}
                      isMine={myAreaIds.has(area.id)}
                      onChanged={onChanged}
                      onStartInterview={onStartInterview}
                      busy={busyArea === area.id}
                      onOpenLink={onOpenLink}
                      siteUrl={siteUrl}
                    />
                    <Backup area={area} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
