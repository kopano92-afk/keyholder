// Queue worker: runs one full scan of one Jira project as the app, for up to 15 minutes.
// Reads issues, comments and labelled Confluence pages from the time window, scores each
// area and stores the result. Safe to run twice for the same project: it overwrites.

import api from '@forge/api';
import { getUsers, getBaseUrl, searchIssues, completeComments, jqlString, CAPTURE_LABEL } from './jira.js';
import { listPagesSince, attachLabels, getPageWithBody, GUIDE_LABEL } from './confluence.js';
import { tallyContributions, summariseArea } from './score.js';
import { getSettings, setScan, listAreas, replaceAreas, listInterviews, setSiteBaseUrl } from '../lib/storage.js';
import { labelFromName, projectKeyOf } from '../lib/validate.js';
import { detectDrift, applyDrift } from '../lib/drift.js';
import { recordScore } from '../lib/scoreHistory.js';
import { mapLimit } from '../lib/http.js';

const TIME_BUDGET_MS = 13 * 60 * 1000; // leave room under the 900 s limit to save results
const DAY_MS = 24 * 60 * 60 * 1000;
const LABEL_RE = /^[A-Za-z0-9._-]{1,100}$/;

const isPerson = (user) => user && user.accountType === 'atlassian';

/** Works out which areas an issue belongs to, given the project's area settings. */
export function areasOfIssue(issue, areaTypes) {
  const f = issue.fields || {};
  const areas = [];
  if (areaTypes.epics) {
    if (f.issuetype?.hierarchyLevel === 1) {
      areas.push({ id: `epic:${issue.key}`, type: 'epic', name: f.summary || issue.key, ref: issue.key });
    } else if (f.parent && f.parent.fields?.issuetype?.hierarchyLevel === 1) {
      areas.push({ id: `epic:${f.parent.key}`, type: 'epic', name: f.parent.fields?.summary || f.parent.key, ref: f.parent.key });
    }
  }
  if (areaTypes.components) {
    for (const c of f.components || []) {
      if (c?.id) areas.push({ id: `component:${c.id}`, type: 'component', name: c.name || `Component ${c.id}`, ref: String(c.id) });
    }
  }
  if (areaTypes.labels) {
    for (const label of f.labels || []) {
      if (LABEL_RE.test(label) && label !== CAPTURE_LABEL) areas.push({ id: `label:${label}`, type: 'label', name: label, ref: label });
    }
  }
  return areas;
}

/** The Confluence label that marks pages about an area. */
export function areaLabel(area) {
  return area.type === 'label' ? area.ref.toLowerCase() : labelFromName(area.name);
}

export async function runScan(projectKey, trigger) {
  const startedAt = new Date();
  const deadline = startedAt.getTime() + TIME_BUDGET_MS;
  const settings = await getSettings(projectKey);
  if (!settings) {
    await setScan(projectKey, { status: 'failed', trigger, startedAt: startedAt.toISOString(), finishedAt: new Date().toISOString(), error: 'Keyholder is not set up for this project yet.' });
    return;
  }
  await setScan(projectKey, { status: 'running', trigger, startedAt: startedAt.toISOString() });

  try {
    const asApp = api.asApp();
    const windowDays = settings.windowDays;
    const windowStart = new Date(startedAt.getTime() - windowDays * DAY_MS);
    const baseUrl = await getBaseUrl(asApp.requestJira);
    await setSiteBaseUrl(baseUrl);

    // 1. Jira issues and comments in the window.
    const jql = `project = ${jqlString(projectKey)} AND updated >= -${windowDays}d ORDER BY updated DESC`;
    const { issues, truncated: issuesTruncated } = await searchIssues(asApp.requestJira, jql, { deadline });
    await completeComments(asApp.requestJira, issues, { deadline });

    const areas = new Map();
    const issuesByArea = new Map(); // areaId -> issues, for checking guides against newer work
    const contributions = [];
    const names = new Map();
    for (const issue of issues) {
      const f = issue.fields || {};
      if ((f.labels || []).includes(CAPTURE_LABEL)) continue; // Keyholder's own tasks are not work in the area
      const issueAreas = areasOfIssue(issue, settings.areaTypes);
      if (!issueAreas.length) continue;
      issueAreas.forEach((area) => {
        if (!areas.has(area.id)) areas.set(area.id, area);
        if (!issuesByArea.has(area.id)) issuesByArea.set(area.id, []);
        issuesByArea.get(area.id).push(issue);
      });

      const resolvedAt = Date.parse(f.resolutiondate || '');
      if (Number.isFinite(resolvedAt) && resolvedAt >= windowStart.getTime() && isPerson(f.assignee)) {
        names.set(f.assignee.accountId, f.assignee.displayName);
        issueAreas.forEach((area) => contributions.push({ areaId: area.id, accountId: f.assignee.accountId, kind: 'resolved' }));
      }
      for (const comment of f.comment?.comments || []) {
        if (Date.parse(comment.created) < windowStart.getTime() || !isPerson(comment.author)) continue;
        names.set(comment.author.accountId, comment.author.displayName);
        issueAreas.forEach((area) => contributions.push({ areaId: area.id, accountId: comment.author.accountId, kind: 'comment' }));
      }
    }

    // 2. Confluence pages in the linked space that carry an area's label.
    const guides = new Map(); // areaId -> { lastEditedAt, url, pageId }
    const areaPages = new Map(); // areaId -> up to 5 newest labelled pages, for the interview brief
    let pageCount = 0;
    let pagesTruncated = false;
    if (settings.spaceId && Date.now() < deadline) {
      const byLabel = new Map();
      for (const area of areas.values()) {
        const label = areaLabel(area);
        if (!byLabel.has(label)) byLabel.set(label, []);
        byLabel.get(label).push(area.id);
      }
      const { pages, truncated } = await listPagesSince(asApp.requestConfluence, settings.spaceId, windowStart.toISOString(), { deadline });
      pagesTruncated = truncated;
      pageCount = pages.length;
      await attachLabels(asApp.requestConfluence, pages, { deadline });

      const pageContributions = [];
      for (const page of pages) {
        const areaIds = [...new Set((page.labels || []).flatMap((label) => byLabel.get(label) || []))];
        if (!areaIds.length) continue;
        if (page.labels.includes(GUIDE_LABEL)) {
          for (const areaId of areaIds) {
            const known = guides.get(areaId);
            if (!known || Date.parse(page.lastEditedAt) > Date.parse(known.lastEditedAt)) {
              guides.set(areaId, { lastEditedAt: page.lastEditedAt, url: page.webui ? `${baseUrl}/wiki${page.webui}` : null, pageId: page.id });
            }
          }
          continue; // a guide is not work in the area
        }
        for (const areaId of areaIds) {
          const list = areaPages.get(areaId) || [];
          if (list.length < 5) {
            list.push({ title: String(page.title).slice(0, 200), url: page.webui ? `${baseUrl}/wiki${page.webui}` : null, authorId: page.authorId, lastEditorId: page.lastEditorId, lastEditedAt: page.lastEditedAt });
            areaPages.set(areaId, list);
          }
        }
        const people = new Set([page.authorId, page.lastEditorId].filter(Boolean));
        for (const accountId of people) {
          areaIds.forEach((areaId) => pageContributions.push({ areaId, accountId, kind: 'page' }));
        }
      }
      // Confluence does not say whether an author is a person or an app, so ask Jira.
      const pageUsers = await getUsers(asApp.requestJira, pageContributions.map((c) => c.accountId));
      for (const c of pageContributions) {
        const user = pageUsers.get(c.accountId);
        if (!isPerson(user)) continue;
        names.set(c.accountId, user.displayName);
        contributions.push(c);
      }
    }

    // 3. Score each area, keeping guide and capture details from earlier runs.
    const tallies = tallyContributions(contributions);
    const previous = new Map((await listAreas(projectKey)).map((area) => [area.id, area]));
    const interviews = new Map((await listInterviews(projectKey)).map((interview) => [interview.areaId, interview]));
    const now = new Date();

    const records = [...areas.values()].map((area) => {
      const before = previous.get(area.id) || {};
      const scanned = guides.get(area.id);
      const storedTime = Date.parse(before.guideDate || '') || 0;
      const scannedTime = Date.parse(scanned?.lastEditedAt || '') || 0;
      const guide =
        scannedTime > storedTime
          ? { guideDate: scanned.lastEditedAt, guideUrl: scanned.url, guidePageId: scanned.pageId }
          : { guideDate: before.guideDate || null, guideUrl: before.guideUrl || null, guidePageId: before.guidePageId || null };
      // The coverage check belongs to the page it was run on; a different guide page has none yet.
      guide.guideCoverage = before.guideCoverage && before.guidePageId === guide.guidePageId ? before.guideCoverage : null;
      const summary = summariseArea(tallies.get(area.id), { guideDate: guide.guideDate, now, windowDays });
      const interview = interviews.get(area.id);
      return {
        id: area.id,
        type: area.type,
        ref: area.ref,
        name: String(area.name).slice(0, 200),
        label: areaLabel(area),
        projectKey,
        windowDays,
        ...summary,
        contributors: summary.contributors.map((c) => ({ ...c, displayName: names.get(c.accountId) || 'Unknown user' })),
        ...guide,
        pages: areaPages.get(area.id) || [],
        interviewStatus: interview?.status || null,
        captureTaskKey: interview?.taskKey || null,
        scannedAt: now.toISOString(),
      };
    });

    // 4. Living guides: check each saved guide against the tickets that came after it.
    const checked = await mapLimit(records, 4, async (record) => {
      if (!record.guidePageId || !record.guideDate || Date.now() > deadline) return record;
      try {
        const page = await getPageWithBody(asApp.requestConfluence, record.guidePageId);
        if (!page) return record;
        const drift = detectDrift({
          guideStorage: page.storage,
          guideDate: record.guideDate,
          issues: issuesByArea.get(record.id) || [],
          projectKey,
          areaName: record.name,
        });
        const guideKeyholderId = interviews.get(record.id)?.keyholderAccountId || null;
        return applyDrift(record, drift, { guideKeyholderId, now });
      } catch (error) {
        console.warn(`Keyholder: guide check for ${record.id} failed`, error?.message, error?.status);
        return record;
      }
    });

    await replaceAreas(projectKey, checked);
    try {
      await recordScore(projectKey, checked, trigger, now);
    } catch (error) {
      console.warn('Keyholder: saving the resilience score failed', error?.message);
    }
    await setScan(projectKey, {
      status: 'done',
      trigger,
      startedAt: startedAt.toISOString(),
      finishedAt: new Date().toISOString(),
      issueCount: issues.length,
      pageCount,
      areaCount: checked.length,
      driftCount: checked.filter((r) => r.drift).length,
      partial: Boolean(issuesTruncated || pagesTruncated),
    });
  } catch (error) {
    console.error(`Keyholder scan of ${projectKey} failed`, error?.message, error?.status, error?.body);
    await setScan(projectKey, {
      status: 'failed',
      trigger,
      startedAt: startedAt.toISOString(),
      finishedAt: new Date().toISOString(),
      error: error?.status ? `A Jira or Confluence call failed (HTTP ${error.status}). Check the app's logs.` : 'The scan stopped with an error. Check the app\'s logs.',
    });
  }
}

/** Forge consumer handler: event.body is { projectKey, trigger }. */
export async function handler(event) {
  let projectKey;
  try {
    projectKey = projectKeyOf(event?.body?.projectKey);
  } catch {
    console.error('Keyholder scan event without a valid project key was ignored');
    return;
  }
  const trigger = event?.body?.trigger === 'weekly' ? 'weekly' : 'manual';
  await runScan(projectKey, trigger);
}
