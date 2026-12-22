import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { ageLabel, ageRows, agoText, liftBests } from '../src/features/trials/data/record-age.ts';

const TZ = 'Australia/Brisbane';
const TODAY = '2026-12-12';
// Local midday on a day, as an instant.
const midday = (day: string) => `${day}T12:00:00+10:00`;
const rec = (exerciseName: string, estimated1rm: number, day: string) => ({ exerciseName, estimated1rm, achievedAt: midday(day) });

test('each main lift keeps its highest estimate and that day; other exercises and no-estimate rows are left out', () => {
  const bests = liftBests(
    [rec('Squat', 120, '2026-10-01'), rec('Back Squat', 130, '2026-11-02'), rec('Bicep Curl', 40, '2026-12-01'), rec('Bench Press', 0, '2026-12-01'), rec('Deadlift', 150, '2026-12-10')],
    TZ,
  );
  assert.deepEqual(bests.map((b) => [b.lift, b.oneRmKg, b.day]).sort(), [
    ['deadlift', 150, '2026-12-10'],
    ['squat', 130, '2026-11-02'],
  ].sort());
});

test('rows are sorted longest first, in whole local days, and a day-boundary record counts as its local day', () => {
  const bests = liftBests(
    [rec('Squat', 100, '2026-10-12'), rec('Deadlift', 140, '2026-12-11'), { exerciseName: 'Bench Press', estimated1rm: 80, achievedAt: '2026-12-11T15:00:00Z' }],
    TZ,
  );
  const rows = ageRows(bests, TODAY);
  assert.deepEqual(rows.map((r) => [r.lift, r.days]), [['squat', 61], ['deadlift', 1], ['bench-press', 0]]);
  assert.equal(agoText(0), 'today');
  assert.equal(agoText(1), '1 day ago');
  assert.equal(agoText(61), '61 days ago');
});

test('a record dated after today reads as today, never negative', () => {
  const [row] = ageRows(liftBests([rec('Squat', 100, '2026-12-14')], TZ), TODAY);
  assert.equal(row.days, 0);
});

test('a lift is spoken whole for TalkBack', () => {
  const [row] = ageRows(liftBests([rec('Squat', 100, '2026-11-02')], TZ), TODAY);
  assert.equal(ageLabel(row, '100 kg'), 'Squat: best 100 kg on 2 Nov, 40 days ago');
});

test('the screen has its empty and error states, a spoken label, and no advice words', () => {
  const source = readFileSync(new URL('../src/features/trials/screens/RecordAgeTrialScreen.tsx', import.meta.url), 'utf8');
  assert.match(source, /No main lift logged yet/);
  assert.match(source, /Couldn’t load your records/);
  assert.match(source, /accessibilityLabel=\{ageLabel\(row, best\)\}/);
  assert.doesNotMatch(source, /plateau|stall|you should/i);
});

test('a best carries the id of the exercise it came from, null when the server sent none', () => {
  const bests = liftBests(
    [{ exerciseId: 'ex-1', ...rec('Squat', 130, '2026-11-02') }, rec('Deadlift', 150, '2026-12-10')],
    TZ,
  );
  assert.deepEqual(bests.map((b) => [b.lift, b.exerciseId]), [['squat', 'ex-1'], ['deadlift', null]]);
});
