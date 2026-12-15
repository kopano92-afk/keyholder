// Pure rules for the page's status message, kept apart from React so they can be unit tested.
// A notice is { kind, text } or null. A 'scan' notice belongs to one scan and goes away once
// that scan has finished, because the scan line under the header then shows the result.

export const NOTICE_KIND = Object.freeze({ SCAN: 'scan', INFO: 'info' });

export const notice = (kind, text) => (text ? { kind, text } : null);

const ACTIVE = new Set(['queued', 'running']);

/** Returns the notice to show after the page reloads its data with this scan status. */
export function noticeAfterRefresh(current, scanStatus) {
  if (current?.kind === NOTICE_KIND.SCAN && !ACTIVE.has(scanStatus)) return null;
  return current;
}

/** Cleans a question typed into the Ask box before it goes into the Rovo prompt. */
export function cleanQuestion(text, maxLength = 300) {
  return String(text || '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

/** The prompt that opens Rovo chat for a question to the handover guides. */
export function askPrompt(question, projectKey) {
  const q = cleanQuestion(question);
  if (!q) return null;
  const scope = projectKey ? ` for project ${projectKey}` : '';
  return `Search the Keyholder handover guides${scope} and answer from them, with links: ${q}`;
}
