import React, { useCallback, useEffect, useRef, useState } from 'react';
import { getOverview, startScan, startInterview, openLink } from './api.js';
import AreaTable from './components/AreaTable.jsx';
import SettingsPanel from './components/SettingsPanel.jsx';
import AskGuides from './components/AskGuides.jsx';
import ResilienceCard from './components/ResilienceCard.jsx';
import DepartureSim from './components/DepartureSim.jsx';
import { NOTICE_KIND, notice as makeNotice, noticeAfterRefresh } from './notice.js';

const POLL_MS = 10000;

function formatDate(iso) {
  if (!iso) return 'never';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? 'never' : d.toLocaleString();
}

function ScanStatus({ scan }) {
  if (!scan || scan.status === 'never') return <span>No scan yet.</span>;
  if (scan.status === 'queued') return <span>Scan queued…</span>;
  if (scan.status === 'running') return <span>Scanning since {formatDate(scan.startedAt)}…</span>;
  if (scan.status === 'failed') return <span className="kh-error-text">Last scan failed: {scan.error}</span>;
  return (
    <span>
      Last scan {formatDate(scan.finishedAt)}: {scan.issueCount} issues, {scan.pageCount} pages, {scan.areaCount} areas
      {scan.partial ? ' (stopped early on a large project, so the oldest work was left out)' : ''}.
      {scan.driftCount ? ` ${scan.driftCount} guide${scan.driftCount === 1 ? ' is' : 's are'} out of date with newer tickets.` : ''}
    </span>
  );
}

function MyInterviews({ interviews, onStart, busyArea }) {
  if (!interviews.length) return null;
  return (
    <section className="kh-card kh-highlight">
      <h2>You have been asked for a handover</h2>
      <p>Your team asked you to share how these areas work. The Keyholder agent asks about your real tickets and saves nothing until you approve the draft.</p>
      <ul className="kh-list">
        {interviews.map((interview) => (
          <li key={interview.areaId}>
            <strong>{interview.areaName}</strong> <span className="kh-muted">({interview.taskKey})</span>{' '}
            <button className="kh-button kh-primary" disabled={busyArea === interview.areaId} onClick={() => onStart(interview.areaId)}>
              {interview.status === 'in_progress' ? 'Continue interview' : 'Start interview'}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function App() {
  const [overview, setOverview] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null); // { kind, text } or null
  const [busyArea, setBusyArea] = useState(null);
  const [scanBusy, setScanBusy] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const timer = useRef(null);

  const load = useCallback(async () => {
    try {
      const data = await getOverview();
      setOverview(data);
      // A "scan started" message goes away once that scan is over; the scan line then shows the result.
      setNotice((current) => noticeAfterRefresh(current, data?.scan?.status));
      setError(null);
      return data;
    } catch (e) {
      setError(e.message);
      return null;
    }
  }, []);

  useEffect(() => {
    load();
    return () => clearTimeout(timer.current);
  }, [load]);

  // Keep refreshing while a scan is queued or running.
  useEffect(() => {
    clearTimeout(timer.current);
    const status = overview?.scan?.status;
    if (status === 'queued' || status === 'running') {
      timer.current = setTimeout(load, POLL_MS);
    }
  }, [overview, load]);

  const runScan = async () => {
    setScanBusy(true);
    setNotice(null);
    try {
      await startScan();
      setNotice(makeNotice(NOTICE_KIND.SCAN, 'Scan started. This page refreshes by itself when it finishes.'));
      await load();
    } catch (e) {
      setNotice(makeNotice(NOTICE_KIND.INFO, e.message));
    } finally {
      setScanBusy(false);
    }
  };

  const onStartInterview = async (areaId) => {
    setBusyArea(areaId);
    setNotice(null);
    try {
      await startInterview(areaId);
      await load();
    } catch (e) {
      setNotice(makeNotice(NOTICE_KIND.INFO, e.message));
    } finally {
      setBusyArea(null);
    }
  };

  if (error) {
    return (
      <main className="kh-page">
        <p className="kh-error-text">{error}</p>
        <button className="kh-button" onClick={load}>Try again</button>
      </main>
    );
  }
  if (!overview) return <main className="kh-page">Loading Keyholder…</main>;

  const myInterviews = overview.myInterviews || [];

  if (!overview.isAdmin) {
    return (
      <main className="kh-page">
        <h1>Keyholder</h1>
        {notice && <p className="kh-notice" role="status">{notice.text}</p>}
        <MyInterviews interviews={myInterviews} onStart={onStartInterview} busyArea={busyArea} />
        {!myInterviews.length && <p>Nothing needs you here. Project admins use this page to find work that only one person knows.</p>}
        <AskGuides projectKey={overview.projectKey} agent={overview.agent} />
      </main>
    );
  }

  const settingsOpen = showSettings || !overview.configured;

  return (
    <main className="kh-page">
      <header className="kh-header">
        <div>
          <h1>Keyholder</h1>
          <p className="kh-muted">Finds work in {overview.projectKey} that only one person understands, and helps them hand it over.</p>
        </div>
        <div className="kh-actions">
          <button className="kh-button" onClick={() => setShowSettings((s) => !s)} disabled={!overview.configured}>
            {settingsOpen ? 'Hide settings' : 'Settings'}
          </button>
          <button
            className="kh-button kh-primary"
            onClick={runScan}
            disabled={scanBusy || !overview.configured || ['queued', 'running'].includes(overview.scan?.status)}
          >
            Scan now
          </button>
        </div>
      </header>

      <p className="kh-muted" role="status">
        <ScanStatus scan={overview.scan} />
      </p>
      {notice && <p className="kh-notice" role="status">{notice.text}</p>}

      {settingsOpen && (
        <SettingsPanel
          settings={overview.settings}
          firstTime={!overview.configured}
          onSaved={async () => {
            setShowSettings(false);
            setNotice(makeNotice(NOTICE_KIND.INFO, 'Settings saved. Click Scan now to look at the project.'));
            await load();
          }}
        />
      )}

      <MyInterviews interviews={myInterviews} onStart={onStartInterview} busyArea={busyArea} />

      {overview.configured && overview.areas?.length > 0 && <ResilienceCard resilience={overview.resilience} />}

      {overview.configured && (
        <AreaTable
          areas={overview.areas || []}
          myAreaIds={new Set(myInterviews.map((i) => i.areaId))}
          onChanged={load}
          onStartInterview={onStartInterview}
          onOpenLink={openLink}
          busyArea={busyArea}
          siteUrl={overview.siteUrl}
        />
      )}

      {overview.configured && <DepartureSim people={overview.people || []} onChanged={load} onOpenLink={openLink} />}

      {overview.configured && <AskGuides projectKey={overview.projectKey} agent={overview.agent} />}
    </main>
  );
}
