import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { forgetTrialViews } from '../src/features/trials/data/trial-resources.ts';
import { defaultTrialState } from '../src/features/trials/data/trial-state.ts';
import { trialById } from '../src/features/trials/registry.ts';
import { exerciseHistorySpec } from '../src/features/workouts/data/models.ts';
import {
  countLine,
  hasRecords,
  recordRows,
  volumeRecords,
  volumeText,
  type Words,
} from '../src/features/trials/data/volume-records.ts';

// Made-up sessions of one lift. Today is 12 Dec; the last 30 days start on 13 Nov.
const TODAY = '2026-12-12';
const entry = (date: string, weightKg: number[], reps: number[], volume: number | null, isDeload = false) => ({
  date,
  sets: reps.length,
  weightKg,
  reps,
  isDeload,
  volume,
});
const words: Words = { load: (kg) => `${kg} kg`, volume: (kg) => volumeText(kg, 'kg') };
const src = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

const history = [
  entry('2026/12/10 12:00', [60, 70, 80], [8, 5, 3], 1070),
  entry('2026/11/01 12:00', [100, 90], [3, 6], 2000), // 90 x 6 = 540 is the best set; best session by volume
  entry('2026/09/20 12:00', [30], [15], 450), // the most reps
];

test('the best set is weight times reps, the best session is the stored volume, the most reps is its own set', () => {
  const r = volumeRecords(history, TODAY);
  assert.equal(r.sessions, 3);
  assert.deepEqual([r.bestSet?.weightKg, r.bestSet?.reps, r.bestSet?.volumeKg, r.bestSet?.day], [90, 6, 540, '2026-11-01']);
  assert.deepEqual([r.bestSession?.volumeKg, r.bestSession?.day], [2000, '2026-11-01']);
  assert.deepEqual([r.mostReps?.reps, r.mostReps?.weightKg, r.mostReps?.day], [15, 30, '2026-09-20']);
});

test('a session’s volume is the stored figure, never worked out from its sets', () => {
  // The sets would make 100 x 3 = 300, but the server stored 4321 (a bodyweight-priced lift, say): that is what shows.
  const r = volumeRecords([entry('2026/12/10 12:00', [100], [3], 4321)], TODAY);
  assert.equal(r.bestSession?.volumeKg, 4321);
  // With no stored volume there is no session record, and none is invented from the sets.
  const none = volumeRecords([entry('2026/12/10 12:00', [100], [3], null)], TODAY);
  assert.equal(none.bestSession, null);
  assert.equal(none.bestSet?.volumeKg, 300);
});

test('the last 30 days are marked, today included, and a record 30 days back is not', () => {
  const r = volumeRecords(
    [entry('2026/11/13 12:00', [80], [5], 400), entry('2026/11/12 12:00', [90], [5], 450)],
    TODAY,
  );
  assert.equal(r.bestSet?.day, '2026-11-12');
  assert.equal(r.bestSet?.recent, false);
  assert.equal(r.bestSession?.recent, false);
  assert.equal(volumeRecords([entry('2026/12/12 08:00', [80], [5], 400)], TODAY).bestSet?.recent, true);
  assert.equal(volumeRecords([entry('2026/11/13 08:00', [80], [5], 400)], TODAY).bestSet?.recent, true);
});

test('deload sessions, sets with no weight or no whole reps, and a future day are left out', () => {
  const r = volumeRecords(
    [
      entry('2026/12/10 12:00', [200], [10], 2000, true),
      entry('2026/12/11 12:00', [0, 80, 90], [20, 5.5, 0], 500),
      entry('2026/12/20 12:00', [300], [5], 1500),
      entry('not a date', [300], [5], 1500),
    ],
    TODAY,
  );
  assert.equal(r.sessions, 1);
  assert.equal(r.bestSet, null);
  assert.equal(r.mostReps, null);
  assert.equal(r.bestSession?.volumeKg, 500);
});

test('ties go to the earlier day, and equal reps go to the heavier set', () => {
  const r = volumeRecords([entry('2026/12/10 12:00', [80], [5], 400), entry('2026/10/10 12:00', [100, 80], [4, 5], 400)], TODAY);
  assert.equal(r.bestSet?.day, '2026-10-10');
  assert.equal(r.bestSession?.day, '2026-10-10');
  assert.deepEqual([r.mostReps?.reps, r.mostReps?.weightKg, r.mostReps?.day], [5, 80, '2026-10-10']);
  const heavier = volumeRecords([entry('2026/12/10 12:00', [60, 80], [8, 8], null)], TODAY);
  assert.equal(heavier.mostReps?.weightKg, 80);
});

test('an empty history has no record, and says so with a count of zero sessions', () => {
  const r = volumeRecords([], TODAY);
  assert.equal(hasRecords(r), false);
  assert.equal(countLine(r), 'No record yet, from 0 sessions.');
  assert.deepEqual(recordRows('Squat', r, words).map((row) => row.text), ['—', '—', '—']);
  assert.equal(recordRows('Squat', r, words)[0].spoken, 'Squat, best set: none yet');
});

test('a short history shows what there is: one session gives a set, a session and a rep record', () => {
  const r = volumeRecords([entry('2026/12/10 12:00', [100], [5], 500)], TODAY);
  assert.equal(countLine(r), '3 of 3 records were set in the last 30 days, from 1 session.');
});

test('each row shows its figure and date and reads whole for TalkBack, with the new mark in words', () => {
  const rows = recordRows('Squat', volumeRecords(history, TODAY), words);
  assert.deepEqual(
    rows.map((row) => [row.label, row.text]),
    [
      ['Best set', '90 kg × 6 = 540 kg · 1 Nov'],
      ['Best session', '2,000 kg · 1 Nov'],
      ['Most reps in a set', '15 reps at 30 kg · 20 Sept'],
    ],
  );
  assert.equal(rows[0].spoken, 'Squat, best set: 90 kg for 6 reps, 540 kg, on 1 Nov');
  const fresh = recordRows('Squat', volumeRecords([entry('2026/12/10 12:00', [100], [1], 100)], TODAY), words);
  assert.match(fresh[0].text, /· new$/);
  assert.match(fresh[0].spoken, /, within the last 30 days$/);
});

test('pounds are whole, and kilograms use the app’s own volume wording', () => {
  assert.equal(volumeText(1000, 'kg'), '1,000 kg');
  assert.equal(volumeText(1000, 'lb'), '2,205 lb');
});

test('the trial is in the hub, off until switched on, and forgets nothing because it keeps nothing of its own', async () => {
  const trial = trialById('volume-records')!;
  assert.equal(trial.screen, 'more-trial-volume-records');
  assert.equal(defaultTrialState()['volume-records'].on, false);
  const forgotten: unknown[] = [];
  await forgetTrialViews({ forgetViews: async (views: unknown[]) => void forgotten.push(...views) } as never, 'volume-records', []);
  assert.deepEqual(forgotten, []);
  assert.match(src('app/trial-screens.ts'), /'more-trial-volume-records': \(\) =>/);
});

test('the history route’s answer carries the stored volume the trial reads', () => {
  const entries = exerciseHistorySpec('Squat').schema.parse({
    exerciseType: 'weighted',
    entries: [{ date: '2026/12/10 12:00', sessionName: 'Legs', sets: 1, weightKg: [100], reps: [5], estimated1rm: 116, volume: 500, isDeload: false, rpeDelta: null }],
  }).entries;
  assert.equal(entries[0].volume, 500);
  assert.equal(volumeRecords(entries, TODAY).bestSession?.volumeKg, 500);
});

test('the screen reads through the gate, labels each row for TalkBack and gives no advice', () => {
  const source = src('features/trials/screens/VolumeRecordsTrialScreen.tsx');
  assert.match(source, /useTrialResource\(/);
  assert.match(source, /accessibilityLabel=\{row\.spoken\}/);
  assert.match(source, /<TrialOff \/>/);
  assert.match(source, /Couldn’t load/);
  assert.doesNotMatch(source, /you should|try to|recommend|aim for/i);
  assert.doesNotMatch(source, /fetch\(|\.post\(|\.put\(/);
});
