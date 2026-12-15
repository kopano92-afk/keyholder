import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stem, contentWords, extractTopics, coverageOf } from '../src/lib/topics.js';
import { summariseWork, topicsForArea } from '../src/lib/keyholderWork.js';
import { storageToLines, guideSections, rankGuideLines, guideMeta, queryStems, decodeEntities } from '../src/lib/guideSearch.js';
import { buildGuidePage, coveragePanel } from '../src/lib/confluenceFormat.js';
import { guideRefs } from '../src/actions/searchHandoverGuides.js';
import { noticeAfterRefresh, notice, NOTICE_KIND, cleanQuestion, askPrompt } from '../static/keyholder-ui/src/notice.js';

// Tickets shaped like the seeded Refunds epic: one keyholder, recurring notes.
const REFUND_TICKETS = [
  ['SUP-2', 'Refund stuck in pending for order 1022', 'Checked the payment provider dashboard, the refund is queued behind the nightly batch.'],
  ['SUP-3', 'Duplicate refund raised for order 1023', 'Reversed the duplicate in the payment provider and noted it on the order.'],
  ['SUP-4', 'Refund stuck in pending for order 1024', 'Checked the payment provider dashboard, the refund is queued behind the nightly batch.'],
  ['SUP-5', 'Refund to expired card for order 1025', 'Card expired, so I sent a store credit code instead.'],
  ['SUP-6', 'Refund approval over the limit for order 1026', 'Over-limit refunds need the finance sign-off form before I push them.'],
  ['SUP-7', 'Refund to expired card for order 1027', 'Card expired, so I sent a store credit code instead.'],
  ['SUP-8', 'Refund approval over the limit for order 1028', 'Over-limit refunds need the finance sign-off form before I push them.'],
  ['SUP-9', 'Partial refund for damaged item on order 1029', 'Checked the payment provider dashboard, the refund is queued behind the nightly batch.'],
];
const docs = REFUND_TICKETS.map(([key, summary, note]) => ({ key, text: `${summary}\n${note}` }));

test('stem matches the usual word forms both ways', () => {
  assert.equal(stem('refunds'), stem('refunded'));
  assert.equal(stem('expired'), stem('expire'));
  assert.equal(stem('queued'), stem('queue'));
  assert.equal(stem('approval'), stem('approve'));
  assert.equal(stem('batches'), stem('batch'));
});

test('contentWords drops stopwords, numbers and short words, and marks phrase breaks', () => {
  const words = contentWords('Refund stuck in pending for order 1022. Store credit!');
  assert.deepEqual(words.map((w) => w.word), ['refund', 'stuck', 'pending', 'store', 'credit']);
  assert.equal(words[1].gapBefore, false); // "refund stuck" is a phrase
  assert.equal(words[2].gapBefore, true); // "in" sat between stuck and pending
  assert.equal(words[3].gapBefore, true); // a full stop and a number sat before store
});

test('extractTopics finds recurring phrases and leaves out the area name', () => {
  const topics = extractTopics(docs, { exclude: ['Refunds', 'SUP'] });
  const labels = topics.map((t) => t.label);
  assert.ok(labels.includes('payment provider'), labels.join(', '));
  assert.ok(labels.includes('nightly batch'), labels.join(', '));
  assert.ok(labels.some((l) => l.includes('store credit')), labels.join(', '));
  assert.ok(!labels.some((l) => /refund/.test(l)), 'area name words are excluded');
  assert.ok(!labels.includes('credit code'), 'a piece of a longer chosen phrase is not repeated');
  for (const topic of topics) {
    assert.ok(topic.docCount >= 2);
    assert.ok(topic.examples.length >= 1 && topic.examples.length <= 3);
  }
});

test('extractTopics needs a topic to recur', () => {
  assert.deepEqual(extractTopics([{ key: 'A-1', text: 'One-off migration of the ledger' }]), []);
  assert.deepEqual(extractTopics([]), []);
});

test('coverageOf finds what the draft leaves out, with example tickets', () => {
  const topics = extractTopics(docs, { exclude: ['Refunds', 'SUP'] });
  const draft = 'Refunds go through the payment provider. If one is queued, it waits for the nightly batch. Over the limit needs finance sign-off.';
  const result = coverageOf(topics, draft);
  assert.equal(result.total, topics.length);
  assert.ok(result.covered.includes('payment provider'));
  assert.ok(result.covered.includes('nightly batch'));
  const missing = result.missing.find((m) => m.label.includes('store credit'));
  assert.ok(missing, 'store credit is reported missing');
  assert.deepEqual(missing.examples, ['SUP-5', 'SUP-7']);
  assert.equal(result.percent, Math.round((result.coveredCount / result.total) * 100));
  assert.equal(coverageOf([], 'anything').percent, null);
});

test('summariseWork keeps only the keyholder\'s tickets and comments', () => {
  const issue = (key, assignee, resolved, comments) => ({
    key,
    fields: {
      summary: `Summary ${key}`,
      assignee: assignee ? { accountId: assignee } : null,
      resolutiondate: resolved ? '2026-11-02T10:00:00.000+0000' : null,
      status: { name: resolved ? 'Done' : 'In Progress' },
      comment: {
        comments: comments.map(([author, text, created]) => ({
          author: { accountId: author },
          created,
          body: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] },
        })),
      },
    },
  });
  const work = summariseWork(
    [
      issue('SUP-1', 'kh', true, [['kh', 'Used the store credit code', '2026-11-01T00:00:00Z']]),
      issue('SUP-2', 'kh', false, []),
      issue('SUP-3', 'other', true, [['kh', 'Payment provider was down', '2026-11-03T00:00:00Z'], ['other', 'Thanks', '2026-11-04T00:00:00Z']]),
      issue('SUP-4', 'other', true, [['other', 'Not mine', '2026-11-05T00:00:00Z']]),
    ],
    'kh',
  );
  assert.deepEqual(work.resolved.map((i) => i.key), ['SUP-1']);
  assert.deepEqual(work.open.map((i) => i.key), ['SUP-2']);
  assert.deepEqual(work.comments.map((c) => c.key), ['SUP-3', 'SUP-1']); // newest first
  assert.deepEqual(work.docs.map((d) => d.key), ['SUP-1', 'SUP-2', 'SUP-3']);
  assert.match(work.docs[2].text, /Payment provider was down/);
  assert.doesNotMatch(work.docs[2].text, /Thanks/);
});

test('topicsForArea leaves out words from the area name and project key', () => {
  const topics = topicsForArea({ docs }, { projectKey: 'SUP', areaName: 'Refunds' });
  assert.ok(topics.length > 0);
  assert.ok(!topics.some((t) => t.stems.includes(stem('refund'))));
});

const GUIDE = buildGuidePage({
  areaName: 'Refunds',
  projectKey: 'SUP',
  keyholderName: 'Kop',
  savedAt: '2026-12-14T16:38:00Z',
  areaUrl: 'https://example.atlassian.net/browse/SUP-1',
  sections: {
    overview: 'Refunds returns money to customers who were charged wrongly.',
    steps: '1. Check the order in the payment provider.\n2. Over R5000 needs the finance sign-off form.\n3. Push the refund; it goes out with the nightly batch.',
    exceptions: '- Expired card: send a store credit code instead.\n- Duplicate refund: reverse it in the payment provider & note it on the order.',
    systems: '- Payment provider dashboard',
    contacts: '- Finance team for sign-off',
    openQuestions: '',
  },
});

test('guideSections turns a Keyholder guide back into headed sections', () => {
  const sections = guideSections(GUIDE.storageBody);
  const headings = sections.map((s) => s.heading);
  assert.deepEqual(headings, ['About this guide', 'What this area is', 'How the work is done', 'Exceptions and traps', 'Where things live', 'Who to ask']);
  const exceptions = sections.find((s) => s.heading === 'Exceptions and traps').lines;
  assert.ok(exceptions.includes('Duplicate refund: reverse it in the payment provider & note it on the order.'));
  assert.deepEqual(guideMeta(sections), { keyholderName: 'Kop', writtenOn: '2026-12-14' });
});

test('storageToLines strips markup and decodes entities', () => {
  assert.deepEqual(storageToLines('<p>A &amp; B<br />C &#39;quoted&#39;</p><ul><li>One</li><li>Two &#x2014; three</li></ul>'), ['A & B', "C 'quoted'", 'One', 'Two — three']);
  assert.equal(decodeEntities('&unknown; &#0;'), '&unknown; ');
});

test('rankGuideLines puts the line that answers the question first', () => {
  const guides = [
    { id: '1', title: GUIDE.title, areaName: 'Refunds', sections: guideSections(GUIDE.storageBody) },
    {
      id: '2',
      title: 'Handover guide: Month-end report (SUP)',
      areaName: 'Month-end report',
      sections: [{ heading: 'How the work is done', lines: ['Run the export after the warehouse sync at 02:00.', 'Send it to finance by the 3rd working day.'] }],
    },
  ];
  const hits = rankGuideLines('How do we refund a customer whose card has expired?', guides);
  assert.ok(hits.length > 0);
  assert.equal(hits[0].guideId, '1');
  assert.match(hits[0].text, /Expired card/);

  const monthEnd = rankGuideLines('When is the month-end report due to finance?', guides);
  assert.equal(monthEnd[0].guideId, '2');
  assert.match(monthEnd[0].text, /3rd working day/);

  assert.deepEqual(rankGuideLines('how does it work?', guides), []);
  assert.deepEqual(queryStems('How does it work?'), []);
});

test('rankGuideLines also searches a hand-written guide with no headings', () => {
  const sections = guideSections('<p>Escalation playbook.</p><ul><li>Called the customer back within the hour.</li></ul>');
  const hits = rankGuideLines('how fast do we call the customer back', [{ id: '9', title: 'Handover guide: Escalations', areaName: 'Escalations', sections }]);
  assert.equal(hits[0].text, 'Called the customer back within the hour.');
});

test('coveragePanel shows the score and the gaps, escaped', () => {
  const html = coveragePanel({ total: 5, coveredCount: 3, percent: 60, missing: [{ label: 'store credit' }, { label: '<script>' }] }, 'Kop');
  assert.match(html, /3 of 5 recurring topics \(60%\)/);
  assert.match(html, /ac:name="note"/);
  assert.match(html, /store credit, &lt;script&gt;/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(coveragePanel({ total: 5, coveredCount: 5, percent: 100, missing: [] }, 'Kop'), /ac:name="tip"/);
  const page = buildGuidePage({ areaName: 'A', projectKey: 'SUP', keyholderName: 'Kop', savedAt: '2026-12-14T00:00:00Z', sections: { overview: 'x', steps: '1. y' }, coverage: { total: 2, coveredCount: 1, percent: 50, missing: [{ label: 'z' }] } });
  assert.match(page.storageBody, /Coverage check: 1 of 2/);
});

test('guideRefs lists each guide page once, newest first, and ignores bad page IDs', () => {
  const refs = guideRefs(
    new Map([
      ['SUP', [
        { id: 'epic:SUP-1', name: 'Refunds', guidePageId: '123', guideDate: '2026-12-14T00:00:00Z' },
        { id: 'epic:SUP-2', name: 'Escalations', guidePageId: '99', guideDate: '2026-12-01T00:00:00Z' },
        { id: 'epic:SUP-3', name: 'Onboarding', guidePageId: null },
        { id: 'epic:SUP-4', name: 'Bad', guidePageId: '../../x' },
      ]],
      ['OPS', [{ id: 'label:x', name: 'Same page', guidePageId: '123', guideDate: '2026-12-15T00:00:00Z' }]],
    ]),
  );
  assert.deepEqual(refs.map((r) => r.pageId), ['123', '99']);
  assert.equal(refs[0].areaName, 'Refunds');
});

test('the scan notice clears once the scan finishes, other notices stay', () => {
  const scanNotice = notice(NOTICE_KIND.SCAN, 'Scan started.');
  const info = notice(NOTICE_KIND.INFO, 'Settings saved.');
  assert.equal(noticeAfterRefresh(scanNotice, 'queued'), scanNotice);
  assert.equal(noticeAfterRefresh(scanNotice, 'running'), scanNotice);
  assert.equal(noticeAfterRefresh(scanNotice, 'done'), null);
  assert.equal(noticeAfterRefresh(scanNotice, 'failed'), null);
  assert.equal(noticeAfterRefresh(info, 'done'), info);
  assert.equal(noticeAfterRefresh(null, 'done'), null);
  assert.equal(notice(NOTICE_KIND.INFO, ''), null);
});

test('the Ask box cleans the question before it goes into the Rovo prompt', () => {
  assert.equal(cleanQuestion('  how do\nwe\u0000 refund?  '), 'how do we refund?');
  assert.equal(cleanQuestion('x'.repeat(400)).length, 300);
  assert.equal(askPrompt('   ', 'SUP'), null);
  assert.equal(askPrompt('how do we refund?', 'SUP'), 'Search the Keyholder handover guides for project SUP and answer from them, with links: how do we refund?');
});
