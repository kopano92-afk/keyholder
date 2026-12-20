import React, { useState } from 'react';
import { requestCapture } from '../api.js';

/**
 * Capture asks the keyholder for a handover (creates a Jira task assigned to them).
 * Start interview opens Rovo for the keyholder themself.
 */
export default function CaptureButton({ area, isMine, onChanged, onStartInterview, busy, onOpenLink, siteUrl }) {
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState(null);

  if (isMine && (area.interviewStatus === 'asked' || area.interviewStatus === 'in_progress')) {
    return (
      <button className="kh-button kh-primary" disabled={busy} onClick={() => onStartInterview(area.id)}>
        {area.interviewStatus === 'in_progress' ? 'Continue interview' : 'Start interview'}
      </button>
    );
  }

  if (area.interviewStatus === 'asked' || area.interviewStatus === 'in_progress') {
    const label = area.interviewStatus === 'asked' ? 'Asked' : 'Interview in progress';
    return (
      <span className="kh-muted">
        {label}
        {area.captureTaskKey && siteUrl && (
          <>
            {' '}
            (
            <button className="kh-link" onClick={() => onOpenLink(`${siteUrl}/browse/${area.captureTaskKey}`)}>
              {area.captureTaskKey}
            </button>
            )
          </>
        )}
      </span>
    );
  }

  if (area.level !== 'red' && area.level !== 'amber') return null;

  const capture = async () => {
    setWorking(true);
    setMessage(null);
    try {
      const result = await requestCapture(area.id);
      setMessage(`Asked in ${result.taskKey}.`);
      await onChanged();
    } catch (e) {
      setMessage(e.message);
    } finally {
      setWorking(false);
    }
  };

  return (
    <span>
      <button className="kh-button kh-primary" onClick={capture} disabled={working}>
        {working ? 'Asking…' : area.drift && area.guideUrl ? 'Update guide' : 'Capture'}
      </button>
      {message && <span className="kh-small"> {message}</span>}
    </span>
  );
}
