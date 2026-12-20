// Rovo action (CREATE): writes the approved guide to Confluence as the signed-in user,
// links it to the area, closes the capture task and marks the area as covered.

import api from '@forge/api';
import { rovoAction, projectInput } from './common.js';
import { getInterview, putInterview, getArea, putArea, getSettings, getSiteBaseUrl, listAreas } from '../lib/storage.js';
import { recordScore } from '../lib/scoreHistory.js';
import { requireKeyholderOrAdmin } from '../lib/permissions.js';
import { projectKeyOf, areaIdOf, textOf, UserFacingError } from '../lib/validate.js';
import { redactSecrets } from '../lib/redact.js';
import { buildGuidePage } from '../lib/confluenceFormat.js';
import { getPage, createPage, updatePage, addPageLabels, GUIDE_LABEL } from '../scan/confluence.js';
import { addRemoteLink, addComment, transitionToDone, adfDoc, getBaseUrl, jqlString } from '../scan/jira.js';
import { rescoreWithGuide } from '../scan/score.js';
import { collectKeyholderWork, topicsForArea } from '../lib/keyholderWork.js';
import { coverageOf } from '../lib/topics.js';

const SECTION_KEYS = ['overview', 'steps', 'exceptions', 'systems', 'contacts', 'openQuestions'];

function areaUrlOf(baseUrl, projectKey, area) {
  if (area.type === 'epic') return `${baseUrl}/browse/${area.ref}`;
  const clause = area.type === 'component' ? `component = ${Number(area.ref)}` : `labels = ${jqlString(area.ref)}`;
  return `${baseUrl}/issues/?jql=${encodeURIComponent(`project = ${jqlString(projectKey)} AND ${clause}`)}`;
}

/** Runs a follow-up step that should not undo a saved guide if it fails. */
async function bestEffort(label, fn) {
  try {
    return await fn();
  } catch (error) {
    console.warn(`Keyholder: ${label} failed`, error?.message, error?.status);
    return null;
  }
}

export const handler = rovoAction('save-handover-guide', async (payload, accountId) => {
  const projectKey = projectKeyOf(projectInput(payload));
  const areaId = areaIdOf(payload.areaId);
  if (payload.keyholderApproved !== true) {
    return { ok: false, message: 'Show the keyholder the full draft and save only after they say it can be saved.' };
  }

  const interview = await getInterview(projectKey, areaId);
  if (!interview) return { ok: false, message: `There is no Keyholder interview for ${areaId} in ${projectKey}.` };
  await requireKeyholderOrAdmin(projectKey, interview, accountId);

  const settings = await getSettings(projectKey);
  if (!settings?.spaceId) throw new UserFacingError('No Confluence space is linked to this project yet. A project admin can pick one in Keyholder settings.');
  const area = await getArea(projectKey, areaId);
  if (!area) throw new UserFacingError('That area is not in the latest scan any more.');

  const sections = {};
  let removed = 0;
  for (const key of SECTION_KEYS) {
    const { text, count } = redactSecrets(textOf(payload[key]));
    sections[key] = text;
    removed += count;
  }
  if (!sections.overview || !sections.steps) {
    return { ok: false, message: 'The guide needs at least an overview and the steps of the work.' };
  }

  const baseUrl = (await getSiteBaseUrl()) || (await getBaseUrl(api.asApp().requestJira));
  const now = new Date();

  // The coverage check runs here on the server, on the exact text being saved, so the number on the
  // page cannot be made up by the agent. If Jira is slow or fails, the guide is saved without it.
  const coverage = await bestEffort('checking coverage', async () => {
    const work = await collectKeyholderWork(api.asUser().requestJira, {
      projectKey,
      areaId,
      keyholderId: interview.keyholderAccountId,
      windowDays: area.windowDays || 180,
    });
    const result = coverageOf(topicsForArea(work, { projectKey, areaName: area.name }), Object.values(sections).join('\n'));
    return result.total ? result : null;
  });

  const { title, storageBody } = buildGuidePage({
    areaName: area.name,
    projectKey,
    keyholderName: interview.keyholderName,
    sections,
    savedAt: now.toISOString(),
    areaUrl: areaUrlOf(baseUrl, projectKey, area),
    redactedCount: removed,
    coverage,
  });

  // Written as the signed-in user, so Confluence's own space permissions apply.
  const asUser = api.asUser();
  let page = null;
  const existingId = interview.guidePageId || area.guidePageId;
  if (existingId) {
    const current = await getPage(asUser.requestConfluence, existingId);
    if (current) {
      page = await updatePage(asUser.requestConfluence, {
        pageId: existingId,
        title: current.title || title,
        storageBody,
        versionNumber: current.version?.number || 1,
      });
    }
  }
  if (!page) page = await createPage(asUser.requestConfluence, { spaceId: settings.spaceId, title, storageBody });

  const pageId = String(page.id);
  const guideUrl = page._links?.webui ? `${baseUrl}/wiki${page._links.webui}` : `${baseUrl}/wiki/pages/viewpage.action?pageId=${pageId}`;

  await bestEffort('labelling the guide', () => addPageLabels(asUser.requestConfluence, pageId, [GUIDE_LABEL, area.label]));
  if (area.type === 'epic') {
    await bestEffort('linking the epic', () =>
      addRemoteLink(asUser.requestJira, area.ref, { globalId: `keyholder-guide-${pageId}`, url: guideUrl, title: page.title || title }),
    );
  }
  if (interview.taskKey) {
    await bestEffort('commenting on the capture task', () =>
      addComment(asUser.requestJira, interview.taskKey, adfDoc(['The handover guide is saved in Confluence.'], { text: page.title || title, href: guideUrl })),
    );
    await bestEffort('closing the capture task', () => transitionToDone(asUser.requestJira, interview.taskKey));
  }

  const guideCoverage = coverage
    ? { percent: coverage.percent, total: coverage.total, coveredCount: coverage.coveredCount, missing: coverage.missing.map((m) => m.label).slice(0, 10), checkedAt: now.toISOString() }
    : null;
  await putInterview(projectKey, areaId, { ...interview, status: 'saved', savedAt: now.toISOString(), savedBy: accountId, guidePageId: pageId, guideUrl, guideCoverage });
  await putArea(projectKey, {
    ...rescoreWithGuide(area, now.toISOString(), now),
    guideUrl,
    guidePageId: pageId,
    guideCoverage,
    drift: null, // the guide was just rewritten, so it is up to date with the tickets again
    interviewStatus: 'saved',
  });
  const scoreHistory = await bestEffort('recording the resilience score', async () => recordScore(projectKey, await listAreas(projectKey), 'guide', now));
  const scoreNow = scoreHistory?.[scoreHistory.length - 1]?.score ?? null;
  const scoreBefore = scoreHistory && scoreHistory.length > 1 ? scoreHistory[scoreHistory.length - 2].score : null;

  return {
    ok: true,
    guideTitle: page.title || title,
    guideUrl,
    removedSensitiveItems: removed,
    coveragePercent: guideCoverage?.percent ?? null,
    topicsNotCovered: guideCoverage?.missing || [],
    resilienceScore: scoreNow,
    resilienceScoreBefore: scoreBefore,
    note: removed ? 'Some text that looked like a password, key, token or card number was removed before saving.' : undefined,
  };
});
