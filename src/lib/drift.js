// Living guides: notices when a saved handover guide falls behind the work.
// After a guide is written, the scan looks at the area's tickets that are newer than the guide.
// If topics keep coming up in them that the guide never mentions, the guide is drifting, and
// the area goes from Covered to Some risk with a reason that names the new topics.
// Pure functions, no API calls, so it is unit tested.

import { extractTopics, coverageOf } from './topics.js';
import { storageToLines } from './guideSearch.js';
import { adfToText } from '../scan/jira.js';
import { daysBetween } from '../scan/score.js';

export const DRIFT = Object.freeze({
  minNewTickets: 3, // fewer newer tickets than this is not enough to judge
  minDocs: 2, // a topic has to come up in at least this many newer tickets
  maxTopics: 3, // topics named in the reason and the update interview
});

const after = (iso, sinceMs) => {
  const t = Date.parse(iso || '');
  return Number.isFinite(t) && t > sinceMs;
};

/**
 * The area's tickets that are newer than the guide, as topic-finding documents.
 * A ticket counts when it was created or resolved after the guide, or has comments after it.
 * Its text is the summary (when created or resolved after the guide) plus the newer comments.
 * Returns [{ key, text, people: [accountId] }].
 */
export function ticketsAfterGuide(issues, guideDate) {
  const since = Date.parse(guideDate || '');
  if (!Number.isFinite(since)) return [];
  const docs = [];
  for (const issue of issues || []) {
    const f = issue?.fields || {};
    const parts = [];
    const people = new Set();
    const newIssue = after(f.created, since) || after(f.resolutiondate, since);
    if (newIssue) {
      parts.push(String(f.summary || '').slice(0, 300));
      if (f.assignee?.accountId) people.add(f.assignee.accountId);
    }
    for (const comment of f.comment?.comments || []) {
      if (!after(comment.created, since)) continue;
      parts.push(adfToText(comment.body, 400));
      if (comment.author?.accountId) people.add(comment.author.accountId);
    }
    if (parts.length) docs.push({ key: issue.key, text: parts.join('\n'), people: [...people] });
  }
  return docs;
}

/**
 * The words a guide says about the work, without Keyholder's own boxes (info, tip and note macros:
 * the coverage note lists topics the guide does NOT cover, so it must not count as covering them).
 */
export function stripKeyholderBoxes(storageBody) {
  return String(storageBody || '').replace(/<ac:structured-macro\b[^>]*ac:name="(?:tip|note|info)"[^>]*>[\s\S]*?<\/ac:structured-macro>/gi, ' ');
}

export function guideTextForDrift(storageBody) {
  return storageToLines(stripKeyholderBoxes(storageBody)).join('\n');
}

/**
 * Compares the guide with the newer tickets.
 * Returns null (not enough newer work, or nothing new) or
 *   { since, newTicketCount, topics: [{ label, ticketCount, exampleTickets }], people: [accountId by how often they appear] }
 */
export function detectDrift({ guideStorage, guideDate, issues, projectKey, areaName }) {
  const docs = ticketsAfterGuide(issues, guideDate);
  if (docs.length < DRIFT.minNewTickets) return null;
  const exclude = [projectKey, ...String(areaName || '').split(/[^\p{L}]+/u)].filter((w) => w && w.length >= 3);
  const topics = extractTopics(docs, { exclude, maxTopics: 8, minDocs: DRIFT.minDocs });
  if (!topics.length) return null;
  const { missing } = coverageOf(topics, guideTextForDrift(guideStorage));
  // A phrase in two tickets is a pattern; a lone word ("wrong", "late") needs three before it counts.
  const gaps = missing
    .filter((m) => m.docCount >= (m.label.includes(' ') ? DRIFT.minDocs : DRIFT.minDocs + 1))
    .slice(0, DRIFT.maxTopics);
  if (!gaps.length) return null;

  const counts = new Map();
  docs.forEach((d) => d.people.forEach((p) => counts.set(p, (counts.get(p) || 0) + 1)));
  return {
    since: guideDate,
    newTicketCount: docs.length,
    topics: gaps.map((g) => ({ label: g.label, ticketCount: g.docCount, exampleTickets: g.examples.slice(0, 3) })),
    people: [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id),
  };
}

const quoteList = (labels) => {
  const q = labels.map((l) => `"${l}"`);
  return q.length <= 1 ? q.join('') : `${q.slice(0, -1).join(', ')} and ${q[q.length - 1]}`;
};

/**
 * Applies a drift result to a scored area record. A covered area becomes Some risk with a reason
 * naming the new topics, and its keyholder is the person who wrote the guide when known, otherwise
 * whoever appears most in the newer tickets. Areas that are already at risk keep their level and
 * just carry the drift details.
 */
export function applyDrift(record, drift, { guideKeyholderId = null, now = new Date() } = {}) {
  if (!drift) return { ...record, drift: null };
  const out = { ...record, drift };
  if (record.level !== 'green' || !record.guideDate) return out;
  const age = daysBetween(record.guideDate, now);
  const labels = drift.topics.map((t) => t.label);
  out.level = 'amber';
  out.reason =
    `The handover guide is ${age === 0 ? 'from today' : `${age} day${age === 1 ? '' : 's'} old`}, but ${drift.newTicketCount} newer tickets keep mentioning ` +
    `${quoteList(labels)}, which the guide does not cover.`;
  const contributorIds = new Set((record.contributors || []).map((c) => c.accountId));
  out.keyholderAccountId =
    guideKeyholderId ||
    drift.people.find((id) => contributorIds.has(id)) ||
    record.contributors?.[0]?.accountId ||
    null;
  return out;
}
