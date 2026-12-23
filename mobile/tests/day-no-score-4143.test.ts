import assert from 'node:assert/strict';
import test from 'node:test';

import { dayScoreRows, dayScoreTile, dayScoresSettled } from '../src/features/health/data/day-scores.ts';

// #4143 item 11: an unscored day says "No score" in muted text, not a coloured dash.

test('a missing score reads "No score", muted', () => {
  assert.deepEqual(dayScoreTile(undefined, 'No score'), { text: 'No score', muted: true });
  assert.deepEqual(dayScoreTile(null, 'No score'), { text: 'No score', muted: true });
  assert.deepEqual(dayScoreTile(Number.NaN, 'No score'), { text: 'No score', muted: true });
});

test('a score of zero is a score, and a real score keeps its figure and colour', () => {
  assert.deepEqual(dayScoreTile(0, 'No score'), { text: '0', muted: false });
  assert.deepEqual(dayScoreTile(82, 'No score'), { text: '82', muted: false });
});

test('the day screen tiles: an empty day says "No score" for scores and "No reading" for resting heart rate', () => {
  assert.deepEqual(dayScoreRows(null), [
    { label: 'Readiness', text: 'No score', muted: true },
    { label: 'HR', text: 'No reading', muted: true },
    { label: 'Sleep', text: 'No score', muted: true },
    { label: 'Activity', text: 'No score', muted: true },
  ]);
  assert.deepEqual(
    dayScoreRows({ scores: { readiness: 82, sleep: 0 }, bodyMeta: { restingHeartRate: 51 } }),
    [
      { label: 'Readiness', text: '82', muted: false },
      { label: 'HR', text: '51', muted: false },
      { label: 'Sleep', text: '0', muted: false },
      { label: 'Activity', text: 'No score', muted: true },
    ],
  );
});

// #4345 item 2: before the data exists, or after a failed load, no tile makes a statement.
test('an unsettled day draws bare dashes, not "No score"', () => {
  for (const tile of dayScoreRows(null, false)) assert.deepEqual({ text: tile.text, muted: tile.muted }, { text: '—', muted: true });
});
test('a settled empty day still says what is missing', () => {
  assert.equal(dayScoreRows(null, true)[0]?.text, 'No score');
});

// #4345 item 2, review round 1: a refresh that fails keeps the old data, and its figures stay.
test('a day that has loaded keeps its figures while a refresh runs or after one fails', () => {
  const loaded = { scores: { readiness: 82 }, bodyMeta: { restingHeartRate: 51 } };
  assert.equal(dayScoresSettled({ data: loaded, loading: false, error: 'Could not refresh.' }), true);
  assert.equal(dayScoresSettled({ data: loaded, loading: false, error: null }), true);
  assert.equal(dayScoresSettled({ data: null, loading: true, error: null }), false);
  assert.equal(dayScoresSettled({ data: null, loading: false, error: 'Could not load.' }), false);
  assert.equal(
    dayScoreRows(loaded, dayScoresSettled({ data: loaded, error: 'Could not refresh.' }))[0]?.text,
    '82',
  );
});
