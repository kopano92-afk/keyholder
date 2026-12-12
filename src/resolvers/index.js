// Resolver functions behind the Keyholder project page.
// The project always comes from the Forge context (the page the user has open), never from the
// page's payload, and every admin-only call is checked here on the server.

import Resolver from '@forge/resolver';
import api from '@forge/api';
import {
  DEFAULT_SETTINGS,
  getSettings,
  saveSettings,
  getScan,
  setScan,
  listAreas,
  getArea,
  putArea,
  getInterview,
  putInterview,
  listInterviews,
  getSiteBaseUrl,
  setSiteBaseUrl,
} from '../lib/storage.js';
import { isProjectAdmin, requireProjectAdmin, callerAccountId, requireKeyholderOrAdmin } from '../lib/permissions.js';
import { UserFacingError, projectKeyOf, areaIdOf, spaceKeyOf, windowDaysOf } from '../lib/validate.js';
import { queueScans } from '../lib/queue.js';
import { sortAreas } from '../scan/score.js';
import { getSpaceByKey } from '../scan/confluence.js';
import { pickTaskIssueType, createIssue, adfDoc, getUsers, getBaseUrl, CAPTURE_LABEL } from '../scan/jira.js';
import { findTeammates } from '../lib/teamworkGraph.js';

export const AGENT = Object.freeze({ key: 'keyholder-interviewer', name: 'Keyholder' });
const SCAN_STALE_MS = 16 * 60 * 1000;

const resolver = new Resolver();

/** Wraps a resolver so the page always gets { ok, data } or { ok: false, error } with a safe message. */
const safe = (fn) => async (req) => {
  try {
    return { ok: true, data: await fn(req) };
  } catch (error) {
    if (error instanceof UserFacingError) return { ok: false, error: error.message };
    console.error('Keyholder resolver error', error?.message, error?.status, error?.body);
    return { ok: false, error: 'Something went wrong. The app logs have the details.' };
  }
};

function projectOf(context) {
  return projectKeyOf(context?.extension?.project?.key);
}

async function baseUrl() {
  const stored = await getSiteBaseUrl();
  if (stored) return stored;
  const url = await getBaseUrl(api.asApp().requestJira);
  await setSiteBaseUrl(url);
  return url;
}

function publicInterview(interview) {
  return {
    areaId: interview.areaId,
    areaName: interview.areaName,
    status: interview.status,
    taskKey: interview.taskKey,
    guideUrl: interview.guideUrl || null,
    requestedAt: interview.requestedAt,
  };
}

resolver.define(
  'getOverview',
  safe(async ({ context }) => {
    const projectKey = projectOf(context);
    const accountId = callerAccountId(context.accountId);
    const [admin, interviews] = await Promise.all([isProjectAdmin(projectKey), listInterviews(projectKey)]);
    const myInterviews = interviews
      .filter((interview) => interview.keyholderAccountId === accountId && interview.status !== 'saved')
      .map(publicInterview);
    const base = { projectKey, isAdmin: admin, myInterviews, agent: AGENT, siteUrl: await baseUrl() };
    if (!admin) return base; // names and risk levels are for project admins only

    const [settings, scan, areas] = await Promise.all([getSettings(projectKey), getScan(projectKey), listAreas(projectKey)]);
    return {
      ...base,
      configured: Boolean(settings),
      settings: settings || { ...DEFAULT_SETTINGS },
      scan,
      areas: sortAreas(areas),
    };
  }),
);

resolver.define(
  'saveSettings',
  safe(async ({ payload, context }) => {
    const projectKey = projectOf(context);
    await requireProjectAdmin(projectKey);
    const spaceKey = spaceKeyOf(payload?.spaceKey);
    const windowDays = windowDaysOf(payload?.windowDays);
    const areaTypes = {
      epics: payload?.areaTypes?.epics === true,
      components: payload?.areaTypes?.components === true,
      labels: payload?.areaTypes?.labels === true,
    };
    if (!areaTypes.epics && !areaTypes.components && !areaTypes.labels) {
      throw new UserFacingError('Pick at least one kind of area: epics, components or labels.');
    }
    // Looked up as the admin, so they can only link a space they can see.
    const space = await getSpaceByKey(api.asUser().requestConfluence, spaceKey);
    if (!space) throw new UserFacingError(`No Confluence space with key ${spaceKey} that you can see.`);
    const settings = { spaceKey: space.key, spaceId: space.id, spaceName: space.name, windowDays, areaTypes };
    await saveSettings(projectKey, settings);
    return settings;
  }),
);

resolver.define(
  'startScan',
  safe(async ({ context }) => {
    const projectKey = projectOf(context);
    await requireProjectAdmin(projectKey);
    if (!(await getSettings(projectKey))) throw new UserFacingError('Save the settings first, then run a scan.');
    const scan = await getScan(projectKey);
    const since = Date.parse(scan.startedAt || scan.queuedAt || '');
    if ((scan.status === 'running' || scan.status === 'queued') && Number.isFinite(since) && Date.now() - since < SCAN_STALE_MS) {
      throw new UserFacingError('A scan is already running. It usually takes a few minutes.');
    }
    await setScan(projectKey, { status: 'queued', trigger: 'manual', queuedAt: new Date().toISOString() });
    await queueScans([projectKey], 'manual');
    return { status: 'queued' };
  }),
);

resolver.define(
  'requestCapture',
  safe(async ({ payload, context }) => {
    const projectKey = projectOf(context);
    const accountId = callerAccountId(context.accountId);
    await requireProjectAdmin(projectKey);
    const areaId = areaIdOf(payload?.areaId);
    const area = await getArea(projectKey, areaId);
    if (!area) throw new UserFacingError('That area is not in the latest scan. Run a scan and try again.');
    if (!['red', 'amber'].includes(area.level) || !area.keyholderAccountId) {
      throw new UserFacingError('Only red and amber areas have a keyholder to interview.');
    }
    const existing = await getInterview(projectKey, areaId);
    if (existing && existing.status !== 'saved') {
      throw new UserFacingError(`A handover interview is already open for this area (${existing.taskKey}).`);
    }
    const keyholder = area.contributors.find((c) => c.accountId === area.keyholderAccountId) || { displayName: 'the keyholder' };

    const asUser = api.asUser();
    const issueTypeId = await pickTaskIssueType(asUser.requestJira, projectKey);
    const created = await createIssue(asUser.requestJira, {
      project: { key: projectKey },
      issuetype: { id: issueTypeId },
      summary: `Keyholder interview: how ${area.name} works`.slice(0, 250),
      assignee: { accountId: area.keyholderAccountId },
      labels: [CAPTURE_LABEL],
      description: adfDoc([
        `You know more about "${area.name}" than anyone else on the team, so we would like to capture how it works before anyone else needs it.`,
        'Open the Keyholder page in this project and click Start interview, or open Rovo chat, pick the Keyholder agent and say "Start my Keyholder handover interview".',
        'The agent asks about your real tickets, shows you a draft and only saves the Confluence guide once you approve it. Never share passwords or keys in the chat.',
      ]),
    });

    const interview = {
      status: 'asked',
      keyholderAccountId: area.keyholderAccountId,
      keyholderName: keyholder.displayName,
      areaName: area.name,
      taskKey: created.key,
      requestedBy: accountId,
      requestedAt: new Date().toISOString(),
      guidePageId: existing?.guidePageId || area.guidePageId || null,
      guideUrl: existing?.guideUrl || area.guideUrl || null,
    };
    await putInterview(projectKey, areaId, interview);
    await putArea(projectKey, { ...area, interviewStatus: 'asked', captureTaskKey: created.key });
    return { taskKey: created.key, taskUrl: `${await baseUrl()}/browse/${created.key}` };
  }),
);

resolver.define(
  'startInterview',
  safe(async ({ payload, context }) => {
    const projectKey = projectOf(context);
    const accountId = callerAccountId(context.accountId);
    const areaId = areaIdOf(payload?.areaId);
    const interview = await getInterview(projectKey, areaId);
    if (!interview || interview.status === 'saved') {
      throw new UserFacingError('There is no open handover interview for this area.');
    }
    await requireKeyholderOrAdmin(projectKey, interview, accountId);
    if (interview.status === 'asked') {
      await putInterview(projectKey, areaId, { ...interview, status: 'in_progress', startedAt: new Date().toISOString() });
      const area = await getArea(projectKey, areaId);
      if (area) await putArea(projectKey, { ...area, interviewStatus: 'in_progress' });
    }
    return {
      agentKey: AGENT.key,
      agentName: AGENT.name,
      prompt: `Start my Keyholder handover interview for project ${projectKey}, area ${areaId} (${interview.areaName}).`,
    };
  }),
);

resolver.define(
  'suggestBackup',
  safe(async ({ payload, context }) => {
    const projectKey = projectOf(context);
    await requireProjectAdmin(projectKey);
    const areaId = areaIdOf(payload?.areaId);
    const area = await getArea(projectKey, areaId);
    if (!area) throw new UserFacingError('That area is not in the latest scan.');
    const keyholderId = area.keyholderAccountId || area.contributors?.[0]?.accountId;
    if (!keyholderId) return { source: 'none', person: null, note: 'Nobody has worked in this area yet.' };

    const graph = await findTeammates(keyholderId);
    if (graph.status === 'ok') {
      // Prefer a teammate who already has some experience in this area.
      const points = new Map((area.contributors || []).map((c) => [c.accountId, c.points]));
      const ranked = [...graph.ids].sort((a, b) => (points.get(b) || 0) - (points.get(a) || 0));
      const users = await getUsers(api.asUser().requestJira, ranked.slice(0, 20));
      const pick = ranked.find((id) => users.get(id)?.accountType === 'atlassian' && users.get(id)?.active !== false);
      if (pick) {
        const inArea = points.has(pick);
        return {
          source: 'teamwork-graph',
          person: { accountId: pick, displayName: users.get(pick).displayName },
          note: inArea ? 'On the same team, and has already worked in this area.' : 'On the same team as the keyholder.',
        };
      }
    }
    const second = (area.contributors || []).find((c) => c.accountId !== keyholderId);
    return {
      source: 'contributors',
      person: second ? { accountId: second.accountId, displayName: second.displayName } : null,
      note: second ? 'The second-biggest contributor in this area.' : 'Nobody else has worked in this area yet.',
      graphStatus: graph.status,
    };
  }),
);

export const handler = resolver.getDefinitions();
