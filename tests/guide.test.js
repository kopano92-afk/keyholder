import { test } from 'node:test';
import assert from 'node:assert/strict';
import { redactSecrets } from '../src/lib/redact.js';
import { escapeXml, textToStorage, buildGuidePage } from '../src/lib/confluenceFormat.js';
import { areaIdOf, projectKeyOf, labelFromName } from '../src/lib/validate.js';
import { teammateIdsFromResponse } from '../src/lib/teamworkGraph.js';

test('redacts passwords, tokens, keys and card numbers', () => {
  const input = [
    'The password: hunter2 is in the vault',
    'Use api key = sk_live_abcdefghijklmnop1234',
    'Token ATATT3xFfGF0abcdefghijklmnopqrstuvwxyz0123',
    'AWS AKIAIOSFODNN7EXAMPLE',
    'Card 4111 1111 1111 1111 on file',
    'Authorization: Bearer abcdefghijklmnopqrstuvwxyz123456',
    'Login at https://admin:s3cret@example.com/path',
  ].join('\n');
  const { text, count } = redactSecrets(input);
  assert.ok(!text.includes('hunter2'));
  assert.ok(!text.includes('sk_live_'));
  assert.ok(!text.includes('ATATT3x'));
  assert.ok(!text.includes('AKIAIOSFODNN7EXAMPLE'));
  assert.ok(!text.includes('4111 1111 1111 1111'));
  assert.ok(!text.includes('abcdefghijklmnopqrstuvwxyz123456'));
  assert.ok(!text.includes('s3cret'));
  assert.ok(count >= 7);
});

test('keeps ordinary text, issue keys, dates, UUIDs and non-card numbers', () => {
  const input = 'Refunds over R5000 need approval in SUP-41 by 2026-12-01. The token is stored in the team vault. Ref 123e4567-e89b-12d3-a456-426614174000, phone 011 555 0199.';
  const { text, count } = redactSecrets(input);
  assert.equal(text, input);
  assert.equal(count, 0);
});

test('escapeXml neutralises markup and macros', () => {
  assert.equal(escapeXml('<script>alert("x")</script> & \'y\''), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;y&#39;');
  assert.equal(escapeXml('<ac:structured-macro ac:name="html">'), '&lt;ac:structured-macro ac:name=&quot;html&quot;&gt;');
  assert.equal(escapeXml('a\u0000b\u0007c'), 'abc');
});

test('textToStorage builds lists and paragraphs with escaped text', () => {
  const out = textToStorage('Intro line\nsecond <b>line</b>\n\n1. First\n2. Second\n- Bullet & more\n\nEnd');
  assert.equal(
    out,
    '<p>Intro line<br />second &lt;b&gt;line&lt;/b&gt;</p><ol><li>First</li><li>Second</li></ol><ul><li>Bullet &amp; more</li></ul><p>End</p>',
  );
});

test('buildGuidePage skips empty sections and notes removed items', () => {
  const { title, storageBody } = buildGuidePage({
    areaName: 'Refunds <test>',
    projectKey: 'SUP',
    keyholderName: 'Thandi',
    sections: { overview: 'How refunds work', steps: '1. Check\n2. Pay', exceptions: '', systems: '', contacts: '- Finance', openQuestions: '' },
    savedAt: '2026-12-12T10:00:00Z',
    areaUrl: 'https://example.atlassian.net/browse/SUP-1',
    redactedCount: 2,
  });
  assert.equal(title, 'Handover guide: Refunds <test> (SUP)');
  assert.ok(storageBody.includes('<h2>What this area is</h2>'));
  assert.ok(storageBody.includes('<h2>Who to ask</h2>'));
  assert.ok(!storageBody.includes('Exceptions and traps'));
  assert.ok(storageBody.includes('Refunds &lt;test&gt;'));
  assert.ok(storageBody.includes('removed 2 items'));
  assert.ok(storageBody.includes('2026-12-12'));
});

test('validators accept good IDs and reject injection attempts', () => {
  assert.equal(projectKeyOf(' sup '), 'SUP');
  assert.equal(areaIdOf('epic:SUP-12'), 'epic:SUP-12');
  assert.equal(areaIdOf('component:10001'), 'component:10001');
  assert.equal(areaIdOf('label:month-end'), 'label:month-end');
  assert.throws(() => projectKeyOf('SUP" OR 1=1'));
  assert.throws(() => areaIdOf('label:refunds" OR project = X'));
  assert.throws(() => areaIdOf('epic:../../etc'));
  assert.equal(labelFromName('Month-end Report!'), 'month-end-report');
});

test('teammateIdsFromResponse reads account IDs from user ARIs', () => {
  const body = {
    data: {
      customQuery: {
        edges: [
          {
            node: {
              columns: [
                {
                  key: 'teammates',
                  value: { nodes: [{ id: 'ari:cloud:identity::user/abc' }, { id: 'ari:cloud:identity::team/t1' }, { id: 'ari:cloud:identity::user/def' }] },
                },
              ],
            },
          },
        ],
      },
    },
  };
  assert.deepEqual(teammateIdsFromResponse(body), ['abc', 'def']);
  assert.deepEqual(teammateIdsFromResponse({}), []);
});
