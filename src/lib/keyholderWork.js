// The keyholder's own recent work in one area: resolved and open tickets and their comments.
// Shared by the interview brief and the coverage check. Jira reads run as the signed-in user,
// so nobody sees a ticket through Keyholder that Jira would not show them.

import { searchIssues, areaJql, adfToText } from '../scan/jira.js';
import { extractTopics } from './topics.js';

export const WORK_FIELDS = ['summary', 'status', 'assignee', 'resolutiondate', 'comment', 'issuetype'];

/**
 * Pure: turns Jira issues into the keyholder's work.
 * Returns {
 *   resolved: [{ key, summary, resolved }]    up to 15, newest first as Jira sorted them
 *   open: [{ key, summary, status }]          up to 10
 *   comments: [{ key, date, excerpt }]        up to 15, newest first
 *   docs: [{ key, text }]                      one per ticket the keyholder worked on, for topic finding
 * }
 */
export function summariseWork(issues, keyholderId) {
  const resolved = [];
  const open = [];
  const comments = [];
  const docs = [];
  for (const issue of issues || []) {
    const f = issue.fields || {};
    const summary = String(f.summary || '').slice(0, 200);
    const mine = f.assignee?.accountId === keyholderId;
    if (mine && f.resolutiondate && resolved.length < 15) {
      resolved.push({ key: issue.key, summary, resolved: String(f.resolutiondate).slice(0, 10) });
    } else if (mine && !f.resolutiondate && open.length < 10) {
      open.push({ key: issue.key, summary, status: f.status?.name || '' });
    }
    const myComments = [];
    for (const comment of f.comment?.comments || []) {
      if (comment.author?.accountId !== keyholderId) continue;
      const excerpt = adfToText(comment.body, 280);
      myComments.push(excerpt);
      comments.push({ key: issue.key, created: comment.created, excerpt });
    }
    if (mine || myComments.length) {
      docs.push({ key: issue.key, text: [summary, ...myComments].join('\n') });
    }
  }
  comments.sort((a, b) => (Date.parse(b.created) || 0) - (Date.parse(a.created) || 0));
  return {
    resolved,
    open,
    comments: comments.slice(0, 15).map(({ key, created, excerpt }) => ({ key, date: String(created || '').slice(0, 10), excerpt })),
    docs,
  };
}

/** Reads the area's tickets as the signed-in user and returns summariseWork() of them. */
export async function collectKeyholderWork(requestJira, { projectKey, areaId, keyholderId, windowDays }) {
  const { issues } = await searchIssues(requestJira, areaJql(projectKey, areaId, windowDays), {
    fields: WORK_FIELDS,
    maxIssues: 100,
  });
  return summariseWork(issues, keyholderId);
}

/**
 * The topics that keep coming up in the keyholder's tickets for this area. Words from the area's
 * own name and the project key are left out, because every ticket in the area has them.
 */
export function topicsForArea(work, { projectKey, areaName }) {
  const exclude = [projectKey, ...String(areaName || '').split(/[^\p{L}]+/u)].filter((w) => w && w.length >= 3);
  return extractTopics(work.docs, { exclude, maxTopics: 10, minDocs: 2 });
}
