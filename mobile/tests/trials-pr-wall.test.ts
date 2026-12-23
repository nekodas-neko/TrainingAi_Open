import assert from 'node:assert/strict';
import test from 'node:test';
import {
  filterWall,
  prWallRows,
  wallEmpty,
  wallExercises,
  wallRowSpoken,
} from '../src/features/trials/data/pr-wall.ts';

const NOW = new Date('2026-12-12T02:00:00Z');
const users = {
  a: { displayName: 'Friend A', avatar: null },
  b: { displayName: 'Friend B', avatar: 'data:image/png;base64,AA==' },
};
const pr = (userId: string, exerciseName: string | undefined, weightKg: number | undefined, at: string) => ({
  type: 'pr',
  userId,
  displayName: userId === 'a' ? 'Friend A' : 'Friend B',
  avatar: null,
  occurredAt: at,
  payload: { exerciseName, weightKg },
});
const other = (type: string, at: string) => ({
  type,
  userId: 'a',
  displayName: 'Friend A',
  avatar: null,
  occurredAt: at,
  payload: { achievementName: 'Workout completed' },
});
const events = [
  pr('a', 'Squat', 140, '2026-12-11T10:00:00Z'),
  other('achievement', '2026-12-11T09:00:00Z'),
  pr('b', 'Bench Press', 100, '2026-12-12T00:00:00Z'),
  pr('b', 'squat ', 120, '2026-12-05T10:00:00Z'),
  other('level_up', '2026-12-04T10:00:00Z'),
  pr('a', undefined, 60, '2026-12-03T10:00:00Z'),
];

test('the wall holds only PRs, newest first, as the feed words them', () => {
  const rows = prWallRows(events, users, NOW);
  assert.deepEqual(rows.map((row) => `${row.name} ${row.exercise}`), [
    'Friend B Bench Press',
    'Friend A Squat',
    'Friend B squat',
  ]);
  assert.equal(rows[0].load, '100 kg');
  assert.equal(rows[0].avatar, 'data:image/png;base64,AA==', 'the avatar comes from the feed’s users');
  assert.equal(rows[0].when, 'about 2 hours ago');
});

test('a PR with no load still shows, and shows no load', () => {
  const rows = prWallRows([pr('a', 'Row', undefined, '2026-12-11T10:00:00Z')], users, NOW);
  assert.equal(rows[0].load, null);
  assert.equal(wallRowSpoken(rows[0]), 'Friend A: new PR on Row, about 16 hours ago');
});

test('the filter lists each exercise once and narrows the wall to it', () => {
  const rows = prWallRows(events, users, NOW);
  assert.deepEqual(wallExercises(rows), ['Bench Press', 'Squat']);
  assert.deepEqual(filterWall(rows, 'Squat').map((row) => row.name), ['Friend A', 'Friend B']);
  assert.equal(filterWall(rows, 'Bench Press').length, 1);
  assert.equal(filterWall(rows, null).length, 3, 'null is every exercise');
  assert.deepEqual(filterWall(rows, 'Deadlift'), []);
});

test('it shows nothing the feed does not already show', () => {
  const rows = prWallRows(events, users, NOW);
  const fields = new Set(rows.flatMap((row) => Object.keys(row)));
  assert.deepEqual(
    [...fields].sort(),
    ['avatar', 'exercise', 'key', 'load', 'name', 'occurredAt', 'userId', 'when'],
  );
});

test('empty states: no activity at all, and activity without a PR', () => {
  assert.match(wallEmpty([], [])?.title ?? '', /No friends’ activity/);
  const noPr = [other('achievement', '2026-12-11T09:00:00Z')];
  assert.match(wallEmpty(noPr, prWallRows(noPr, users, NOW))?.title ?? '', /No personal records/);
  assert.equal(wallEmpty(events, prWallRows(events, users, NOW)), null);
  assert.deepEqual(prWallRows([], {}, NOW), []);
});

test('rows that open a profile say so (#4713)', async () => {
  const { readFileSync } = await import('node:fs');
  const { OPENS_PROFILE_HINT } = await import('../src/features/trials/data/pr-wall.ts');
  assert.equal(OPENS_PROFILE_HINT, 'Opens their profile');
  for (const screen of ['../components/RecordsTab', 'FriendsWeekTrialScreen']) {
    const source = readFileSync(new URL(`../src/features/trials/screens/${screen}.tsx`, import.meta.url), 'utf8');
    assert.match(source, /accessibilityHint=\{OPENS_PROFILE_HINT\}/, screen);
  }
});
