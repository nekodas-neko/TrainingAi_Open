import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCatalog } from '../src/features/workouts/catalog.ts';
import { createWorkout, type WorkoutRecord } from '../src/features/workouts/logging/workout.ts';
import {
  personalRecordNames,
  personalRecordSet,
  personalRecordShareText,
  personalRecordShareTexts,
} from '../src/features/workouts/logging/summary.ts';
import { loggingFixture, programId } from './logging-fixture.ts';

// #4878 item 2: a record's share text carries the set that set it, in the person's unit.

let seq = 1;
const uuid = () => `48790000-0000-4000-8000-${String(seq++).padStart(12, '0')}`;

function done(sets: Array<[string, string]>, row: Record<string, unknown> = {}): WorkoutRecord {
  const f = loggingFixture();
  Object.assign(f.response.exercises[0], { allTimePr1rm: 20, ...row });
  const preview = buildCatalog(f.meta, f.next, f.all, f.reader).program!.sessions[0];
  const w = createWorkout(preview, programId, 'Australia/Brisbane', false, Date.parse('2026-11-08T08:00:00Z'), uuid);
  const exercise = w.exercises[0];
  exercise.sets = sets.map(([weight, reps], i) => ({
    ...exercise.sets[0],
    id: uuid(),
    weight,
    reps,
    startedAt: 1_800_000_000_000 + i * 1000,
    completedAt: 1_800_000_000_500 + i * 1000,
  }));
  return w;
}

test('the text carries the set that set the record, in kg', () => {
  const w = done([['60', '8'], ['100', '5'], ['80', '8']]);
  assert.deepEqual(personalRecordNames(w), ['Bench press']);
  assert.deepEqual(personalRecordSet(w.exercises[0]), { weightKg: 100, reps: 5 });
  assert.equal(
    personalRecordShareTexts(w, {})['Bench press'],
    '🏆 New personal record on Bench press, 100 kg × 5! #TrainingAi',
  );
});

test('a lift logged in lb shares in lb', () => {
  const w = done([['100', '5']]);
  const texts = personalRecordShareTexts(w, { [w.exercises[0].id]: 'lb' });
  assert.equal(texts['Bench press'], '🏆 New personal record on Bench press, 220.5 lb × 5! #TrainingAi');
});

test('a record with no load falls back to today\'s text', () => {
  assert.equal(personalRecordShareText('Bench press'), '🏆 New personal record on Bench press! #TrainingAi');
  assert.equal(
    personalRecordShareText('Pull-up', { weightKg: 0, reps: 8 }),
    '🏆 New personal record on Pull-up! #TrainingAi',
  );
  const w = done([['0', '8']], { exerciseType: 'bodyweight' });
  assert.equal(personalRecordShareTexts(w, {})['Bench press'], '🏆 New personal record on Bench press! #TrainingAi');
});

test('an added load on a bodyweight lift is the added load, never body weight', () => {
  const w = done([['10', '6']], { exerciseType: 'bodyweight' });
  assert.equal(personalRecordShareTexts(w, {})['Bench press'], '🏆 New personal record on Bench press, 10 kg × 6! #TrainingAi');
});

test('one text per record, none for a session that set none', () => {
  const none = done([['100', '5']], { allTimePr1rm: 1000 });
  assert.deepEqual(personalRecordShareTexts(none, {}), {});
  assert.deepEqual(Object.keys(personalRecordShareTexts(done([['100', '5']]), {})), ['Bench press']);
});

test('a re-logged lift shares its record in the unit saved under the original id', () => {
  const w = done([['100', '5']]);
  const original = '48780000-0000-4000-8000-00000000bbbb';
  w.exercises[0] = { ...w.exercises[0], relogOf: original };
  const texts = personalRecordShareTexts(w, { [original]: 'lb' });
  assert.equal(texts['Bench press'], '🏆 New personal record on Bench press, 220.5 lb × 5! #TrainingAi');
});
