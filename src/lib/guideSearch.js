// Pure helpers for "Ask the handover guides": turns a guide page (Confluence storage format)
// into sections of plain text, and ranks the lines that best answer a question with BM25,
// a standard keyword-ranking formula. No outside AI: the Rovo agent writes the answer from
// the ranked excerpts and cites the guides.

import { contentWords } from './topics.js';

// Words in a question that say nothing about what is being asked.
const QUESTION_WORDS = ['how', 'what', 'when', 'where', 'who', 'why', 'which', 'does', 'should', 'can', 'could', 'would', 'know', 'tell', 'explain', 'work', 'works', 'guide', 'handover', 'keyholder'];

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function decodeEntities(text) {
  return String(text || '').replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (m, code) => {
    if (code[0] === '#') {
      const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
    }
    return ENTITIES[code.toLowerCase()] ?? m;
  });
}

/** Storage-format HTML to lines of plain text: one line per paragraph, list item or line break. */
export function storageToLines(html) {
  const text = String(html || '')
    .replace(/<ac:parameter[\s\S]*?<\/ac:parameter>/gi, ' ')
    .replace(/<(br|\/p|\/li|\/h[1-6]|\/tr|\/blockquote)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return decodeEntities(text)
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

/**
 * Splits a guide page into sections by its h2 headings.
 * Returns [{ heading, lines: [..] }]. Text before the first heading is the "About this guide" section.
 */
export function guideSections(storageBody) {
  const parts = String(storageBody || '').split(/<h2\b[^>]*>([\s\S]*?)<\/h2>/i);
  const sections = [];
  const intro = storageToLines(parts[0]);
  if (intro.length) sections.push({ heading: 'About this guide', lines: intro });
  for (let i = 1; i < parts.length; i += 2) {
    const heading = storageToLines(parts[i]).join(' ') || 'Section';
    const lines = storageToLines(parts[i + 1]);
    if (lines.length) sections.push({ heading, lines });
  }
  return sections;
}

export function queryStems(question) {
  return [...new Set(contentWords(question, QUESTION_WORDS).map((w) => w.stem))];
}

/**
 * Ranks guide lines against a question.
 * guides: [{ id, title, url, areaName, sections: [{ heading, lines }] , ...meta }]
 * Returns up to `limit` hits, best first: { guideId, heading, text, score }.
 * Each line is scored with its section heading and the guide's area name, so a question
 * like "how do refunds get approved" finds the Refunds guide's approval step.
 */
export function rankGuideLines(question, guides, { limit = 6, k1 = 1.2, b = 0.75 } = {}) {
  const terms = queryStems(question);
  if (!terms.length) return [];

  const chunks = [];
  for (const guide of guides) {
    const context = `${guide.areaName || ''} ${guide.title || ''}`;
    const sections = guide.sections || [];
    // Keyholder's own guides start with an "about" box that says who and when, not how; skip it
    // unless the page has nothing else (a guide written by hand without headings).
    const onlyIntro = sections.every((s) => s.heading === 'About this guide');
    for (const section of sections) {
      if (section.heading === 'About this guide' && !onlyIntro) continue;
      for (const line of section.lines) {
        const stems = contentWords(`${line} ${section.heading} ${context}`).map((w) => w.stem);
        chunks.push({ guideId: guide.id, heading: section.heading, text: line, stems });
      }
    }
  }
  if (!chunks.length) return [];

  const df = new Map();
  for (const chunk of chunks) {
    for (const s of new Set(chunk.stems)) df.set(s, (df.get(s) || 0) + 1);
  }
  const avgLength = chunks.reduce((sum, c) => sum + c.stems.length, 0) / chunks.length || 1;
  const n = chunks.length;

  const scored = chunks.map((chunk) => {
    const tf = new Map();
    chunk.stems.forEach((s) => tf.set(s, (tf.get(s) || 0) + 1));
    let score = 0;
    for (const term of terms) {
      const f = tf.get(term) || 0;
      if (!f) continue;
      const idf = Math.log(1 + (n - df.get(term) + 0.5) / (df.get(term) + 0.5));
      score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * chunk.stems.length) / avgLength)));
    }
    return { guideId: chunk.guideId, heading: chunk.heading, text: chunk.text, score: Math.round(score * 1000) / 1000 };
  });

  const ranked = scored.filter((hit) => hit.score > 0).sort((a, b2) => b2.score - a.score);
  // Lines that only match on a weak word (often just the area's name) add noise, so keep
  // only lines that score at least a quarter of the best line.
  const floor = ranked.length ? ranked[0].score * 0.25 : 0;
  return ranked.filter((hit) => hit.score >= floor).slice(0, limit);
}

/** Keyholder and date from the "About this guide" box that Keyholder writes on every guide. */
export function guideMeta(sections) {
  const about = (sections.find((s) => s.heading === 'About this guide')?.lines || []).join(' ');
  const match = about.match(/interview with (.+?) on (\d{4}-\d{2}-\d{2})/);
  return match ? { keyholderName: match[1], writtenOn: match[2] } : { keyholderName: null, writtenOn: null };
}
