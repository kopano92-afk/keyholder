// Confluence reads and writes. Every function takes `requestConfluence`, either
// api.asApp().requestConfluence (the scan) or api.asUser().requestConfluence (the guide),
// so Confluence's own permissions apply to the right person.
//
// Endpoints used (Confluence Cloud REST v2, plus one v1 label endpoint that has no v2 equivalent):
//   GET  /wiki/api/v2/spaces?keys=KEY                       find a space by key
//   GET  /wiki/api/v2/spaces/{id}/pages                      pages in a space, newest change first
//   GET  /wiki/api/v2/pages/{id}/labels                      labels of a page
//   GET  /wiki/api/v2/pages/{id}                             current version of a page
//   GET  /wiki/api/v2/pages/{id}?body-format=storage         a guide's text, for Ask the handover guides
//   POST /wiki/api/v2/pages                                  create the guide
//   PUT  /wiki/api/v2/pages/{id}                             update the guide
//   POST /wiki/rest/api/content/{id}/label                   add labels to the guide

import { route } from '@forge/api';
import { cursorFromNextLink, mapLimit, readJson, withRetry } from '../lib/http.js';

export const GUIDE_LABEL = 'keyholder-guide';
const JSON_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' };

export async function getSpaceByKey(requestConfluence, spaceKey) {
  const response = await withRetry(() => requestConfluence(route`/wiki/api/v2/spaces?keys=${spaceKey}&limit=1`, { headers: { Accept: 'application/json' } }));
  const body = await readJson(response, 'Confluence space lookup');
  const space = (body.results || [])[0];
  return space ? { id: String(space.id), key: space.key, name: space.name } : null;
}

/**
 * Pages in a space changed since `sinceIso`, newest first, up to maxPages.
 * Each item: { id, title, authorId, createdAt, lastEditorId, lastEditedAt, webui }.
 */
export async function listPagesSince(requestConfluence, spaceId, sinceIso, { maxPages = 500, deadline = Infinity } = {}) {
  const since = Date.parse(sinceIso);
  const pages = [];
  let cursor = null;
  let truncated = false;
  for (;;) {
    const response = await withRetry(() =>
      requestConfluence(
        cursor
          ? route`/wiki/api/v2/spaces/${spaceId}/pages?limit=250&sort=-modified-date&status=current&cursor=${cursor}`
          : route`/wiki/api/v2/spaces/${spaceId}/pages?limit=250&sort=-modified-date&status=current`,
        { headers: { Accept: 'application/json' } },
      ),
    );
    const body = await readJson(response, 'Confluence pages');
    let reachedOld = false;
    for (const page of body.results || []) {
      const lastEditedAt = page.version?.createdAt || page.createdAt;
      if (Date.parse(lastEditedAt) < since) {
        reachedOld = true;
        break;
      }
      pages.push({
        id: String(page.id),
        title: page.title,
        authorId: page.authorId || null,
        createdAt: page.createdAt,
        lastEditorId: page.version?.authorId || null,
        lastEditedAt,
        webui: page._links?.webui || null,
      });
    }
    cursor = cursorFromNextLink(body._links?.next);
    if (reachedOld || !cursor) break;
    if (pages.length >= maxPages || Date.now() > deadline) {
      truncated = true;
      break;
    }
  }
  return { pages: pages.slice(0, maxPages), truncated };
}

/** Adds `labels` (array of label names) to each page. */
export async function attachLabels(requestConfluence, pages, { deadline = Infinity } = {}) {
  await mapLimit(pages, 5, async (page) => {
    if (Date.now() > deadline) {
      page.labels = [];
      return;
    }
    const response = await withRetry(() =>
      requestConfluence(route`/wiki/api/v2/pages/${page.id}/labels?limit=100`, { headers: { Accept: 'application/json' } }),
    );
    const body = await readJson(response, `Labels of page ${page.id}`);
    page.labels = (body.results || []).map((label) => String(label.name).toLowerCase());
  });
  return pages;
}

export async function getPage(requestConfluence, pageId) {
  const response = await withRetry(() => requestConfluence(route`/wiki/api/v2/pages/${pageId}`, { headers: { Accept: 'application/json' } }));
  if (response.status === 404) return null;
  return readJson(response, 'Reading the guide');
}

/**
 * A page with its storage-format body, or null when it is gone or the caller may not read it.
 * Called as the user for guide search, so Confluence decides what each person can read.
 */
export async function getPageWithBody(requestConfluence, pageId) {
  const response = await withRetry(() =>
    requestConfluence(route`/wiki/api/v2/pages/${pageId}?body-format=storage`, { headers: { Accept: 'application/json' } }),
  );
  if (response.status === 404 || response.status === 403 || response.status === 401) return null;
  const page = await readJson(response, `Reading page ${pageId}`);
  return {
    id: String(page.id),
    title: String(page.title || ''),
    storage: page.body?.storage?.value || '',
    lastEditedAt: page.version?.createdAt || page.createdAt || null,
    webui: page._links?.webui || null,
  };
}

/**
 * Creates a page. If the title is already taken in the space, retries once with the date added.
 * Returns the created page (v2 shape).
 */
export async function createPage(requestConfluence, { spaceId, title, storageBody }) {
  const attempt = (pageTitle) =>
    withRetry(() =>
      requestConfluence(route`/wiki/api/v2/pages`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ spaceId, status: 'current', title: pageTitle, body: { representation: 'storage', value: storageBody } }),
      }),
    );
  let response = await attempt(title);
  if (response.status === 400 || response.status === 409) {
    const text = await response.text();
    if (/title/i.test(text)) {
      const stamp = new Date().toISOString().replace('T', ' ').slice(0, 16);
      response = await attempt(`${title} (${stamp} UTC)`);
    } else {
      throw new Error(`Creating the guide failed with HTTP ${response.status}: ${text.slice(0, 300)}`);
    }
  }
  return readJson(response, 'Creating the guide');
}

export async function updatePage(requestConfluence, { pageId, title, storageBody, versionNumber }) {
  const response = await withRetry(() =>
    requestConfluence(route`/wiki/api/v2/pages/${pageId}`, {
      method: 'PUT',
      headers: JSON_HEADERS,
      body: JSON.stringify({
        id: pageId,
        status: 'current',
        title,
        body: { representation: 'storage', value: storageBody },
        version: { number: versionNumber + 1, message: 'Updated by Keyholder after a new interview' },
      }),
    }),
  );
  return readJson(response, 'Updating the guide');
}

export async function addPageLabels(requestConfluence, pageId, labels) {
  const response = await withRetry(() =>
    requestConfluence(route`/wiki/rest/api/content/${pageId}/label`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify(labels.map((name) => ({ prefix: 'global', name }))),
    }),
  );
  return readJson(response, 'Labelling the guide');
}
