// Jira reads and writes. Every function takes `requestJira`, which is either
// api.asApp().requestJira (the scan) or api.asUser().requestJira (page and agent calls),
// so the caller decides whose permissions apply.
//
// Endpoints used (Jira Cloud REST v3):
//   POST /rest/api/3/search/jql                    enhanced JQL search, paged with nextPageToken
//   GET  /rest/api/3/issue/{id}/comment            remaining comments when a search page cuts them short
//   GET  /rest/api/3/user/bulk                     display names and account types
//   GET  /rest/api/3/serverInfo                    the site's base URL
//   GET  /rest/api/3/issue/createmeta/{key}/issuetypes   issue types allowed in the project
//   POST /rest/api/3/issue                         create the capture task
//   POST /rest/api/3/issue/{key}/comment           comment on the capture task
//   GET/POST /rest/api/3/issue/{key}/transitions   close the capture task
//   POST /rest/api/3/issue/{key}/remotelink        link the guide to the epic

import { route } from '@forge/api';
import { mapLimit, readJson, withRetry } from '../lib/http.js';

export const SCAN_FIELDS = ['summary', 'issuetype', 'parent', 'components', 'labels', 'assignee', 'resolutiondate', 'comment', 'status', 'created'];
export const CAPTURE_LABEL = 'keyholder-capture';

const JSON_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' };

/** Quotes a value for use inside JQL. */
export function jqlString(value) {
  return `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/**
 * Runs a JQL search and returns every issue, up to maxIssues.
 * Stops early (truncated: true) at maxIssues or when the deadline (ms timestamp) passes.
 */
export async function searchIssues(requestJira, jql, { fields = SCAN_FIELDS, maxIssues = 3000, deadline = Infinity } = {}) {
  const issues = [];
  let nextPageToken;
  let truncated = false;
  for (;;) {
    const body = { jql, fields, maxResults: 100 };
    if (nextPageToken) body.nextPageToken = nextPageToken;
    const response = await withRetry(() =>
      requestJira(route`/rest/api/3/search/jql`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body) }),
    );
    const page = await readJson(response, 'Jira search');
    issues.push(...(page.issues || []));
    nextPageToken = page.nextPageToken;
    if (page.isLast || !nextPageToken) break;
    if (issues.length >= maxIssues || Date.now() > deadline) {
      truncated = true;
      break;
    }
  }
  return { issues: issues.slice(0, maxIssues), truncated };
}

/** Makes sure issue.fields.comment.comments holds every comment, fetching the rest if the search cut them short. */
export async function completeComments(requestJira, issues, { deadline = Infinity } = {}) {
  const incomplete = issues.filter((issue) => {
    const c = issue.fields?.comment;
    return c && Array.isArray(c.comments) && c.total > c.comments.length;
  });
  await mapLimit(incomplete, 4, async (issue) => {
    if (Date.now() > deadline) return;
    const all = [];
    let startAt = 0;
    for (;;) {
      const response = await withRetry(() =>
        requestJira(route`/rest/api/3/issue/${issue.id}/comment?startAt=${startAt}&maxResults=100`, { headers: { Accept: 'application/json' } }),
      );
      const page = await readJson(response, `Comments for ${issue.key}`);
      all.push(...(page.comments || []));
      startAt += (page.comments || []).length;
      if (!page.comments?.length || startAt >= page.total || Date.now() > deadline) break;
    }
    issue.fields.comment.comments = all;
  });
}

/** Looks up users by account ID, 90 at a time. Returns Map<accountId, { displayName, accountType, active }>. */
export async function getUsers(requestJira, accountIds) {
  const unique = [...new Set(accountIds.filter(Boolean))];
  const users = new Map();
  for (let i = 0; i < unique.length; i += 90) {
    const params = new URLSearchParams();
    unique.slice(i, i + 90).forEach((id) => params.append('accountId', id));
    params.set('maxResults', '90');
    const response = await withRetry(() => requestJira(route`/rest/api/3/user/bulk?${params}`, { headers: { Accept: 'application/json' } }));
    const page = await readJson(response, 'User lookup');
    for (const user of page.values || []) {
      users.set(user.accountId, { displayName: user.displayName, accountType: user.accountType, active: user.active });
    }
  }
  return users;
}

export async function getBaseUrl(requestJira) {
  const response = await withRetry(() => requestJira(route`/rest/api/3/serverInfo`, { headers: { Accept: 'application/json' } }));
  const info = await readJson(response, 'Site info');
  return String(info.baseUrl || '').replace(/\/+$/, '');
}

/** Picks the issue type for the capture task: "Task" if allowed, otherwise the first standard type that is not an epic. */
export async function pickTaskIssueType(requestJira, projectKey) {
  const response = await withRetry(() =>
    requestJira(route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes?maxResults=100`, { headers: { Accept: 'application/json' } }),
  );
  const body = await readJson(response, 'Issue types');
  const types = (body.issueTypes || body.values || []).filter((t) => !t.subtask);
  const task = types.find((t) => String(t.name).toLowerCase() === 'task') || types.find((t) => (t.hierarchyLevel ?? 0) === 0);
  if (!task) throw new Error(`No issue type for tasks in ${projectKey}`);
  return task.id;
}

/** Atlassian Document Format: paragraphs of plain text, with an optional link paragraph. */
export function adfDoc(paragraphs, link) {
  const content = paragraphs.map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] }));
  if (link) {
    content.push({
      type: 'paragraph',
      content: [{ type: 'text', text: link.text, marks: [{ type: 'link', attrs: { href: link.href } }] }],
    });
  }
  return { type: 'doc', version: 1, content };
}

export async function createIssue(requestJira, fields) {
  const response = await withRetry(() =>
    requestJira(route`/rest/api/3/issue`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ fields }) }),
  );
  return readJson(response, 'Creating the capture task');
}

export async function addComment(requestJira, issueKey, adfBody) {
  const response = await withRetry(() =>
    requestJira(route`/rest/api/3/issue/${issueKey}/comment`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ body: adfBody }) }),
  );
  return readJson(response, `Comment on ${issueKey}`);
}

/** Moves an issue to its first transition whose target status is in the Done category. Returns true if it moved. */
export async function transitionToDone(requestJira, issueKey) {
  const response = await withRetry(() => requestJira(route`/rest/api/3/issue/${issueKey}/transitions`, { headers: { Accept: 'application/json' } }));
  const body = await readJson(response, `Transitions for ${issueKey}`);
  const done = (body.transitions || []).find((t) => t.to?.statusCategory?.key === 'done');
  if (!done) return false;
  const move = await withRetry(() =>
    requestJira(route`/rest/api/3/issue/${issueKey}/transitions`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ transition: { id: done.id } }),
    }),
  );
  return move.ok;
}

/** Adds (or updates, by globalId) a web link on an issue. */
export async function addRemoteLink(requestJira, issueKey, { globalId, url, title }) {
  const response = await withRetry(() =>
    requestJira(route`/rest/api/3/issue/${issueKey}/remotelink`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ globalId, object: { url, title } }),
    }),
  );
  return readJson(response, `Link on ${issueKey}`);
}

/** JQL that selects the issues of one area inside a project. */
export function areaJql(projectKey, areaId, windowDays) {
  const i = areaId.indexOf(':');
  const type = areaId.slice(0, i);
  const value = areaId.slice(i + 1);
  let clause;
  if (type === 'epic') clause = `(parent = ${jqlString(value)} OR key = ${jqlString(value)})`;
  else if (type === 'component') clause = `component = ${Number(value)}`;
  else clause = `labels = ${jqlString(value)}`;
  return `project = ${jqlString(projectKey)} AND ${clause} AND updated >= -${Number(windowDays)}d ORDER BY updated DESC`;
}

/** Flattens Atlassian Document Format to plain text, for short comment excerpts. */
export function adfToText(node, limit = 300) {
  const parts = [];
  const walk = (n) => {
    if (!n || parts.join('').length > limit) return;
    if (typeof n.text === 'string') parts.push(n.text);
    if (n.type === 'mention' && n.attrs?.text) parts.push(n.attrs.text);
    (n.content || []).forEach(walk);
    if (n.type === 'paragraph' || n.type === 'listItem') parts.push(' ');
  };
  if (typeof node === 'string') return node.slice(0, limit);
  walk(node);
  return parts.join('').replace(/\s+/g, ' ').trim().slice(0, limit);
}
