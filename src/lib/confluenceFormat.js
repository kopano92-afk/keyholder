// Builds the handover guide in Confluence storage format.
// Every piece of text that came from the chat is escaped here, so nothing the agent
// or the keyholder typed can become markup, macros or scripts on the page.

export function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    // Characters that are not allowed in XML 1.0 would make Confluence reject the page.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '');
}

const BULLET_RE = /^\s*[-*•]\s+(.*)$/;
const NUMBERED_RE = /^\s*\d{1,3}[.)]\s+(.*)$/;

/**
 * Turns plain text into storage format: lines starting with "- " become a bullet list,
 * lines starting with "1." become a numbered list, other lines become paragraphs.
 */
export function textToStorage(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let list = null; // { tag, items }
  let paragraph = [];

  const flushParagraph = () => {
    if (paragraph.length) out.push(`<p>${paragraph.map(escapeXml).join('<br />')}</p>`);
    paragraph = [];
  };
  const flushList = () => {
    if (list) out.push(`<${list.tag}>${list.items.map((item) => `<li>${escapeXml(item)}</li>`).join('')}</${list.tag}>`);
    list = null;
  };

  for (const raw of lines) {
    const line = raw.trimEnd();
    const bullet = line.match(BULLET_RE);
    const numbered = bullet ? null : line.match(NUMBERED_RE);
    if (bullet || numbered) {
      flushParagraph();
      const tag = bullet ? 'ul' : 'ol';
      if (!list || list.tag !== tag) {
        flushList();
        list = { tag, items: [] };
      }
      list.items.push((bullet || numbered)[1].trim());
    } else if (!line.trim()) {
      flushParagraph();
      flushList();
    } else {
      flushList();
      paragraph.push(line.trim());
    }
  }
  flushParagraph();
  flushList();
  return out.join('');
}

const SECTIONS = [
  ['overview', 'What this area is'],
  ['steps', 'How the work is done'],
  ['exceptions', 'Exceptions and traps'],
  ['systems', 'Where things live'],
  ['contacts', 'Who to ask'],
  ['openQuestions', 'Open questions'],
];

/**
 * sections: { overview, steps, exceptions, systems, contacts, openQuestions } as plain text.
 * Returns { title, storageBody }.
 */
export function buildGuidePage({ areaName, projectKey, keyholderName, sections, savedAt, areaUrl, redactedCount = 0 }) {
  const title = `Handover guide: ${String(areaName).slice(0, 150)} (${projectKey})`;
  const date = new Date(savedAt).toISOString().slice(0, 10);
  const parts = [];
  parts.push(
    '<ac:structured-macro ac:name="info" ac:schema-version="1"><ac:rich-text-body>' +
      `<p>Written with Keyholder from an interview with ${escapeXml(keyholderName)} on ${escapeXml(date)}. ` +
      'It records how this work is done today so that someone else can pick it up.</p>' +
      (areaUrl ? `<p>Area in Jira: <a href="${escapeXml(areaUrl)}">${escapeXml(areaName)}</a></p>` : '') +
      '</ac:rich-text-body></ac:structured-macro>',
  );
  for (const [key, heading] of SECTIONS) {
    const text = sections[key];
    if (!text || !String(text).trim()) continue;
    parts.push(`<h2>${escapeXml(heading)}</h2>`);
    parts.push(textToStorage(text));
  }
  if (redactedCount > 0) {
    parts.push(
      `<p><em>Keyholder removed ${redactedCount} item${redactedCount === 1 ? '' : 's'} that looked like a password, key, token or card number. ` +
        'Ask the keyholder where the credential is stored instead of writing it here.</em></p>',
    );
  }
  return { title, storageBody: parts.join('') };
}
