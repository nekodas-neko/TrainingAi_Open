import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  MIN_COMPARED_SESSIONS,
  SESSIONS_READ,
  repsLostSessions,
  sessionRow,
  summarise,
  summaryLine,
  summarySpoken,
  workingSets,
} from '../src/features/trials/data/reps-lost.ts';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { defaultTrialState } from '../src/features/trials/data/trial-state.ts';
import { trialById } from '../src/features/trials/registry.ts';

// Made-up sessions. Today is 12 Dec.
const TODAY = '2026-12-12';
const entry = (date: string, weightKg: number[], reps: number[], isDeload = false) => ({ date, sets: reps.length, weightKg, reps, isDeload, volume: null });
const src = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

test('working sets are the sets at the heaviest weight: warm-ups and back-off sets are left out', () => {
  const sets = workingSets({ weightKg: [60, 80, 100, 100, 100, 80], reps: [5, 3, 5, 5, 4, 8] });
  assert.deepEqual(sets, { topKg: 100, reps: [5, 5, 4] });
});

test('weights within one plate step are one weight, a whole step apart are two', () => {
  assert.deepEqual(workingSets({ weightKg: [100, 100.4, 99.9], reps: [5, 4, 3] })?.reps, [5, 4, 3]);
  assert.deepEqual(workingSets({ weightKg: [102.5, 100, 100], reps: [3, 5, 5] })?.reps, [3], 'a 2.5 kg lighter set is a back-off set');
});

test('a set with no weight, no whole rep count or a different length of reps is skipped', () => {
  assert.deepEqual(workingSets({ weightKg: [0, 100, 100, Number.NaN], reps: [10, 5, 4.5, 3] }), { topKg: 100, reps: [5] });
  assert.equal(workingSets({ weightKg: [0, 0], reps: [10, 8] }), null);
  assert.equal(workingSets({ weightKg: [], reps: [] }), null);
  assert.deepEqual(workingSets({ weightKg: [100, 100, 100], reps: [5, 4] })?.reps, [5, 4]);
});

test('reps lost is the first working set minus the last, and a single set at the top has none', () => {
  const rows = repsLostSessions(
    [
      entry('2026/12/10 12:00', [60, 100, 100, 100], [8, 5, 5, 2]),
      entry('2026/12/03 12:00', [100, 80], [3, 8]), // one set at the top
      entry('2026/11/26 12:00', [100, 100], [4, 6]), // reps went up
    ],
    TODAY,
  );
  assert.deepEqual(rows.map((r) => r.lost), [3, null, -2]);
  assert.equal(sessionRow(rows[1], '100 kg').text, '100 kg: 3 · one set');
  assert.match(sessionRow(rows[0], '100 kg').text, /5, 5, 2 · 3 reps lost/);
  assert.match(sessionRow(rows[2], '100 kg').text, /2 reps gained/);
});

test('deload and future sessions are left out, and only the latest 12 are read, newest first', () => {
  const entries = [
    entry('2026/12/20 12:00', [100, 100], [5, 4]),
    entry('2026/12/10 12:00', [100, 100], [5, 4], true),
    ...Array.from({ length: 14 }, (_, i) => entry(`2026/11/${String(28 - i).padStart(2, '0')} 12:00`, [100, 100], [5, 4])),
  ];
  const rows = repsLostSessions(entries, TODAY);
  assert.equal(rows.length, SESSIONS_READ);
  assert.equal(rows[0].day, '2026-11-28');
  assert.ok(rows.every((r) => r.day <= TODAY));
});

test('median and range appear from three sessions with two or more sets, never fewer', () => {
  const mk = (...lost: (number | null)[]) =>
    summarise(lost.map((l, i) => ({ key: `k${i}`, day: `2026-11-${10 + i}`, topKg: 100, reps: l === null ? [5] : [5 + l, 5], lost: l })));
  const few = mk(2, 3, null);
  assert.equal(few.compared, 2);
  assert.equal(few.median, null);
  assert.match(summaryLine(few), new RegExp(`Needs ${MIN_COMPARED_SESSIONS} sessions`));
  const enough = mk(1, 3, 2, null);
  assert.deepEqual([enough.median, enough.min, enough.max, enough.compared, enough.sessions], [2, 1, 3, 3, 4]);
  assert.match(summaryLine(enough), /Median 2 reps lost, range 1 lost to 3 lost, across 3 sessions with two or more sets, from 4 sessions/);
  assert.equal(summarise([]).sessions, 0);
  assert.equal(summaryLine(summarise([])), 'No session to read yet.');
  assert.match(summarySpoken('Squat', enough), /^Squat, reps lost from first set to last: Median/);
});

test('it is registered, off by default, owns no saved view, and its sentence is its own', () => {
  const trial = trialById('reps-lost');
  assert.equal(trial?.screen, 'more-trial-reps-lost');
  assert.equal(defaultTrialState()['reps-lost'].on, false);
  assert.deepEqual(TRIAL_VIEWS['reps-lost'](), []);
  assert.match(src('features/trials/screens/RepsLostTrialScreen.tsx'), /useTrialGate\('reps-lost'/);
  assert.match(src('app/trial-screens.ts'), /more-trial-reps-lost/);
});

test('the screen says it is a proxy, not a measurement', () => {
  assert.match(src('features/trials/data/reps-lost.ts'), /rough proxy for fatigue within a session, not a measurement/);
});

test('two sessions on one day at the same top weight have different row keys (#4784)', () => {
  const rows = repsLostSessions(
    [
      entry('2026/12/10 08:00', [100, 100], [5, 4]),
      entry('2026/12/10 17:00', [100, 100], [5, 3]),
      entry('2026/12/09 08:00', [100, 100], [5, 4]),
    ],
    TODAY,
  );
  assert.equal(rows.length, 3);
  assert.equal(new Set(rows.map((r) => r.key)).size, 3, rows.map((r) => r.key).join(' | '));
  assert.match(src('features/trials/screens/RepsLostTrialScreen.tsx'), /key=\{session\.key\}/);
  assert.doesNotMatch(src('features/trials/screens/RepsLostTrialScreen.tsx'), /key=\{session\.day/);
});
