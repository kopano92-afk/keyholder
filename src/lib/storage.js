// Every Forge key-value storage key and read/write lives here.
//
// Key patterns:
//   settings:PROJECT            linked Confluence space, time window, area types
//   area:PROJECT:AREA           one record per area (top 5 contributors, risk, guide, capture)
//   scan:PROJECT                scan status
//   interview:PROJECT:AREA      keyholder, capture task, status (asked, in_progress, saved)
//   site:baseUrl                the site's base URL, for building links
//   history:PROJECT             resilience score after each scan and each saved guide (newest last)

import { kvs, WhereConditions } from '@forge/kvs';

export const DEFAULT_SETTINGS = Object.freeze({
  spaceKey: null,
  spaceId: null,
  spaceName: null,
  windowDays: 180,
  areaTypes: { epics: true, components: true, labels: false },
});

const BATCH_SIZE = 20;

const settingsKey = (projectKey) => `settings:${projectKey}`;
const areaKey = (projectKey, areaId) => `area:${projectKey}:${areaId}`;
const areaPrefix = (projectKey) => `area:${projectKey}:`;
const scanKey = (projectKey) => `scan:${projectKey}`;
const interviewKey = (projectKey, areaId) => `interview:${projectKey}:${areaId}`;
const historyKey = (projectKey) => `history:${projectKey}`;
const SITE_KEY = 'site:baseUrl';

async function listByPrefix(prefix, maxItems = 2000) {
  const items = [];
  let cursor;
  do {
    let query = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(100);
    if (cursor) query = query.cursor(cursor);
    const page = await query.getMany();
    for (const result of page.results) items.push({ key: result.key, value: result.value });
    cursor = page.nextCursor;
  } while (cursor && items.length < maxItems);
  return items;
}

async function setMany(entries) {
  for (let i = 0; i < entries.length; i += BATCH_SIZE) {
    const result = await kvs.batchSet(entries.slice(i, i + BATCH_SIZE));
    if (result?.failedKeys?.length) {
      throw new Error(`Storage write failed for ${result.failedKeys.length} keys`);
    }
  }
}

async function deleteMany(keys) {
  for (let i = 0; i < keys.length; i += BATCH_SIZE) {
    await kvs.batchDelete(keys.slice(i, i + BATCH_SIZE).map((key) => ({ key })));
  }
}

// Settings

export async function getSettings(projectKey) {
  const stored = await kvs.get(settingsKey(projectKey));
  if (!stored) return null;
  return { ...DEFAULT_SETTINGS, ...stored, areaTypes: { ...DEFAULT_SETTINGS.areaTypes, ...(stored.areaTypes || {}) } };
}

export async function saveSettings(projectKey, settings) {
  await kvs.set(settingsKey(projectKey), { ...settings, projectKey, updatedAt: new Date().toISOString() });
}

/** Project keys that an admin has set up. The weekly scan covers exactly these. */
export async function listConfiguredProjects() {
  const items = await listByPrefix('settings:');
  return items.map((item) => item.key.slice('settings:'.length));
}

// Areas

export async function getArea(projectKey, areaId) {
  return kvs.get(areaKey(projectKey, areaId));
}

export async function putArea(projectKey, area) {
  await kvs.set(areaKey(projectKey, area.id), area);
}

export async function listAreas(projectKey) {
  const items = await listByPrefix(areaPrefix(projectKey));
  return items.map((item) => item.value);
}

/** Writes the new set of areas for a project and removes areas that no longer exist. */
export async function replaceAreas(projectKey, areas) {
  const existing = await listByPrefix(areaPrefix(projectKey));
  const keep = new Set(areas.map((area) => areaKey(projectKey, area.id)));
  await setMany(areas.map((area) => ({ key: areaKey(projectKey, area.id), value: area })));
  await deleteMany(existing.map((item) => item.key).filter((key) => !keep.has(key)));
}

// Scan status

export async function getScan(projectKey) {
  return (await kvs.get(scanKey(projectKey))) || { status: 'never' };
}

export async function setScan(projectKey, scan) {
  await kvs.set(scanKey(projectKey), scan);
}

// Interviews

export async function getInterview(projectKey, areaId) {
  return kvs.get(interviewKey(projectKey, areaId));
}

export async function putInterview(projectKey, areaId, interview) {
  await kvs.set(interviewKey(projectKey, areaId), { ...interview, projectKey, areaId, updatedAt: new Date().toISOString() });
}

/** Interviews in one project, or in every project when projectKey is not given. */
export async function listInterviews(projectKey) {
  const items = await listByPrefix(projectKey ? `interview:${projectKey}:` : 'interview:');
  return items.map((item) => item.value);
}

// Resilience score history

export async function getHistory(projectKey) {
  const stored = await kvs.get(historyKey(projectKey));
  return Array.isArray(stored) ? stored : [];
}

export async function setHistory(projectKey, history) {
  await kvs.set(historyKey(projectKey), history);
}

// Site

export async function getSiteBaseUrl() {
  return kvs.get(SITE_KEY);
}

export async function setSiteBaseUrl(baseUrl) {
  await kvs.set(SITE_KEY, baseUrl);
}
