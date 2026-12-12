import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tallyContributions, summariseArea, peopleToCover, riskLevel, rescoreWithGuide, sortAreas, POINTS } from '../src/scan/score.js';

const NOW = new Date('2026-12-12T12:00:00Z');
const daysAgo = (n) => new Date(NOW.getTime() - n * 86400000).toISOString();

test('tallyContributions adds points by kind per area and person', () => {
  const tallies = tallyContributions([
    { areaId: 'epic:SUP-1', accountId: 'a', kind: 'resolved' },
    { areaId: 'epic:SUP-1', accountId: 'a', kind: 'comment' },
    { areaId: 'epic:SUP-1', accountId: 'b', kind: 'page' },
    { areaId: 'epic:SUP-2', accountId: 'a', kind: 'comment' },
    { areaId: 'epic:SUP-2', accountId: 'a', kind: 'unknown' },
    { areaId: '', accountId: 'a', kind: 'comment' },
  ]);
  assert.equal(tallies.get('epic:SUP-1').get('a'), POINTS.resolved + POINTS.comment);
  assert.equal(tallies.get('epic:SUP-1').get('b'), POINTS.page);
  assert.equal(tallies.get('epic:SUP-2').get('a'), POINTS.comment);
  assert.equal(tallies.size, 2);
});

test('peopleToCover counts contributors needed for 80% of points', () => {
  assert.equal(peopleToCover([80, 10, 10], 100), 1);
  assert.equal(peopleToCover([50, 30, 20], 100), 2);
  assert.equal(peopleToCover([25, 25, 25, 25], 100), 4);
  assert.equal(peopleToCover([], 0), 0);
});

test('one dominant person and no guide is red, with that person as keyholder', () => {
  const tally = new Map([['alice', 30], ['bob', 6], ['cara', 4]]);
  const area = summariseArea(tally, { now: NOW, windowDays: 180 });
  assert.equal(area.level, 'red');
  assert.equal(area.keyholderAccountId, 'alice');
  assert.equal(area.topShare, 0.75);
  assert.equal(area.peopleNeeded, 2);
  assert.match(area.reason, /75% of the work/);
  assert.match(area.reason, /no handover guide/);
});

test('top share between 50% and 70% is amber', () => {
  const area = summariseArea(new Map([['alice', 12], ['bob', 8]]), { now: NOW });
  assert.equal(area.level, 'amber');
  assert.equal(area.keyholderAccountId, 'alice');
});

test('shared work is green and names no keyholder', () => {
  const area = summariseArea(new Map([['a', 10], ['b', 9], ['c', 8], ['d', 7]]), { now: NOW });
  assert.equal(area.level, 'green');
  assert.equal(area.keyholderAccountId, null);
});

test('a fresh guide turns a red area green', () => {
  const area = summariseArea(new Map([['alice', 40], ['bob', 2]]), { now: NOW, guideDate: daysAgo(10) });
  assert.equal(area.level, 'green');
  assert.match(area.reason, /10 days ago/);
});

test('a stale guide keeps a dominated area red and makes shared work amber', () => {
  const red = summariseArea(new Map([['alice', 40], ['bob', 2]]), { now: NOW, guideDate: daysAgo(120) });
  assert.equal(red.level, 'red');
  assert.match(red.reason, /120 days old/);
  const amber = summariseArea(new Map([['a', 10], ['b', 9], ['c', 8]]), { now: NOW, guideDate: daysAgo(120) });
  assert.equal(amber.level, 'amber');
});

test('too little activity is "none", not red', () => {
  const area = summariseArea(new Map([['alice', 3]]), { now: NOW });
  assert.equal(area.level, 'none');
  assert.equal(area.keyholderAccountId, null);
});

test('only the top five contributors are kept', () => {
  const tally = new Map(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id, i) => [id, 10 - i]));
  const area = summariseArea(tally, { now: NOW });
  assert.equal(area.contributors.length, 5);
  assert.deepEqual(area.contributors.map((c) => c.accountId), ['a', 'b', 'c', 'd', 'e']);
});

test('riskLevel thresholds are inclusive', () => {
  assert.equal(riskLevel({ topShare: 0.7, totalPoints: 10, guideAgeDays: null, windowDays: 180 }).level, 'red');
  assert.equal(riskLevel({ topShare: 0.5, totalPoints: 10, guideAgeDays: null, windowDays: 180 }).level, 'amber');
  assert.equal(riskLevel({ topShare: 0.49, totalPoints: 10, guideAgeDays: null, windowDays: 180 }).level, 'green');
  assert.equal(riskLevel({ topShare: 0.9, totalPoints: 10, guideAgeDays: 90, windowDays: 180 }).level, 'green');
});

test('rescoreWithGuide updates level after a guide is saved', () => {
  const area = summariseArea(new Map([['alice', 40], ['bob', 2]]), { now: NOW });
  const after = rescoreWithGuide({ ...area, windowDays: 180 }, NOW.toISOString(), NOW);
  assert.equal(after.level, 'green');
  assert.equal(after.keyholderAccountId, null);
  assert.equal(after.guideDate, NOW.toISOString());
});

test('sortAreas puts red first, then amber, green and none', () => {
  const sorted = sortAreas([
    { name: 'G', level: 'green', topShare: 0.3 },
    { name: 'N', level: 'none', topShare: 0 },
    { name: 'R', level: 'red', topShare: 0.8 },
    { name: 'A', level: 'amber', topShare: 0.6 },
  ]);
  assert.deepEqual(sorted.map((a) => a.name), ['R', 'A', 'G', 'N']);
});
