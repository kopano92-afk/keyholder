// Pure text helpers for the coverage check: finds the topics that keep coming up in the
// keyholder's own tickets and checks which of them a draft handover guide talks about.
// No API calls and no outside AI, so it is fast, free and unit tested.

// Common English words, plus words that appear in almost every support ticket and say
// nothing about how a piece of work is done.
const STOPWORDS = new Set(
  `a about above after again against all also am an and any are as at be because been before being below between both but by
  can cannot could did do does doing done down during each few for from further had has have having he her here hers him his
  how i if in into is it its itself just let me more most my no nor not now of off on once only or other our ours out over own
  same she should so some such than that the their theirs them then there these they this those through to too under until up
  very was we were what when where which while who whom why will with would you your yours yes ok okay via per get got
  please thanks thank hi hello still already again also within without across onto upon
  issue issues ticket tickets task tasks order orders customer customers request requests fix fixed fixes add added update
  updated need needs needed done check checked sent send new old one two three first last next today tomorrow yesterday week
  weeks day days month months year years time times thing things way make made use used using asap note noted see
  instead behind ahead around back again later soon then because since though eventually
  raise raised logged created opened closed resolved reopened assigned`
    .split(/\s+/)
    .filter(Boolean),
);

const MIN_WORD_LENGTH = 3;

/** A light suffix stripper so "refunds", "refunded" and "refunding" match. Same rules on both sides of every comparison. */
export function stem(word) {
  let w = String(word || '').toLowerCase();
  if (w.length > 4 && w.endsWith('sses')) w = w.slice(0, -2);
  else if (w.length > 4 && w.endsWith('ies')) w = `${w.slice(0, -3)}y`;
  else if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') && !w.endsWith('us')) w = w.slice(0, -1);
  if (w.length > 5 && w.endsWith('al')) w = w.slice(0, -2);
  if (w.length > 4 && w.endsWith('e')) w = w.slice(0, -1);
  return w;
}

/**
 * Splits text into content words, in order. Each item is { word, stem, gapBefore }, where gapBefore is
 * true when a stopword, number or punctuation mark stood between this word and the one before it.
 */
export function contentWords(text, extraStopwords = []) {
  // Extra stopwords are compared by stem, so excluding "refunds" also drops "refund" and "refunded".
  const extra = new Set(extraStopwords.map((w) => stem(w)));
  const out = [];
  let gap = true;
  for (const raw of String(text || '').toLowerCase().split(/([^\p{L}]+)/u)) {
    if (!raw) continue;
    if (!/^\p{L}+$/u.test(raw)) {
      // Spaces keep words adjacent; anything else (digits, punctuation, line breaks) breaks a phrase.
      if (!/^[ \t]+$/.test(raw)) gap = true;
      continue;
    }
    if (raw.length < MIN_WORD_LENGTH || STOPWORDS.has(raw) || extra.has(stem(raw))) {
      gap = true;
      continue;
    }
    out.push({ word: raw, stem: stem(raw), gapBefore: gap });
    gap = false;
  }
  return out;
}

/** The set of stems in a text, for coverage and search matching. */
export function stemSet(text, extraStopwords = []) {
  return new Set(contentWords(text, extraStopwords).map((w) => w.stem));
}

/**
 * Finds topics that come up again and again in a set of documents (one per ticket).
 * docs: [{ key, text }]. Returns up to maxTopics items:
 *   { label, stems: [..], docCount, examples: [issue keys] }
 * A topic is a phrase of up to three words, or a single word, that appears in at least minDocs documents.
 * Longer phrases rank higher; shorter pieces of a chosen phrase are skipped.
 */
export function extractTopics(docs, { exclude = [], maxTopics = 10, minDocs = 2 } = {}) {
  const stats = new Map(); // id -> { stems, docs:Set, surface:Map<string,count>, words: 1 | 2 | 3 }
  const note = (id, stems, surface, key, words) => {
    if (!stats.has(id)) stats.set(id, { stems, docs: new Set(), surface: new Map(), words });
    const s = stats.get(id);
    s.docs.add(key);
    s.surface.set(surface, (s.surface.get(surface) || 0) + 1);
  };

  docs.forEach((doc, index) => {
    const key = doc.key || `doc-${index}`;
    const words = contentWords(doc.text, exclude);
    words.forEach((w, i) => {
      note(w.stem, [w.stem], w.word, key, 1);
      const prev = words[i - 1];
      if (prev && !w.gapBefore && prev.stem !== w.stem) {
        note(`${prev.stem} ${w.stem}`, [prev.stem, w.stem], `${prev.word} ${w.word}`, key, 2);
        const first = words[i - 2];
        if (first && !prev.gapBefore && first.stem !== prev.stem && first.stem !== w.stem) {
          note(`${first.stem} ${prev.stem} ${w.stem}`, [first.stem, prev.stem, w.stem], `${first.word} ${prev.word} ${w.word}`, key, 3);
        }
      }
    });
  });

  const candidates = [...stats.values()]
    .filter((s) => s.docs.size >= minDocs)
    .map((s) => ({
      label: [...s.surface.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0],
      stems: s.stems,
      docCount: s.docs.size,
      examples: [...s.docs].slice(0, 3),
      docs: s.docs,
      // More tickets wins; on a tie the longer phrase wins, because it is the fuller name for the idea.
      weight: s.docs.size + 0.25 * (s.words - 1),
      phrase: s.words > 1,
      words: s.words,
    }))
    .sort((a, b) => b.weight - a.weight || b.words - a.words || a.label.localeCompare(b.label));

  const chosen = [];
  const usedStems = new Set();
  const sameDocs = (a, b) => a.size === b.size && [...a].every((d) => b.has(d));
  // A phrase that shares a word with a chosen topic and only shows up in tickets that topic
  // already covers is the same idea seen through other words ("credit code" after
  // "store credit code"), so it is skipped.
  const overlapsChosen = (c) =>
    chosen.some((t) => t.stems.some((s) => c.stems.includes(s)) && [...c.docs].every((d) => t.docs.has(d)));
  // A single word found in exactly the same tickets as a chosen topic comes from the same sentence.
  const shadowedWord = (c) => chosen.some((t) => sameDocs(t.docs, c.docs));
  for (const c of candidates) {
    if (chosen.length >= maxTopics) break;
    if (c.phrase) {
      if (c.stems.every((s) => usedStems.has(s)) || overlapsChosen(c)) continue;
    } else if (usedStems.has(c.stems[0]) || shadowedWord(c)) {
      continue;
    }
    chosen.push(c);
    c.stems.forEach((s) => usedStems.add(s));
  }
  return chosen.map(({ label, stems, docCount, examples }) => ({ label, stems, docCount, examples }));
}

/**
 * Checks which topics a draft mentions. A topic counts as covered when every word of it
 * (after stemming) appears somewhere in the draft.
 * Returns { total, coveredCount, percent (0-100 or null), covered: [labels], missing: [{ label, examples, docCount }] }.
 */
export function coverageOf(topics, draftText) {
  const draft = stemSet(draftText);
  const covered = [];
  const missing = [];
  for (const topic of topics) {
    if (topic.stems.every((s) => draft.has(s))) covered.push(topic.label);
    else missing.push({ label: topic.label, examples: topic.examples, docCount: topic.docCount });
  }
  const total = topics.length;
  return {
    total,
    coveredCount: covered.length,
    percent: total ? Math.round((covered.length / total) * 100) : null,
    covered,
    missing,
  };
}
