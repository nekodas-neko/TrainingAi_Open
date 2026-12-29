import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { TRIAL_IDS, trialById } from '../src/features/trials/registry.ts';
import {
  LEVEL_WINDOW_DAYS,
  STRENGTH_SEX_KEY,
  levelText,
  liftRows,
  ratioText,
  readSexAnswer,
  saveSexAnswer,
} from '../src/features/trials/data/strength-trial.ts';
import { strengthLevel } from '@trainingai/shared/health/strength-standards';
import { sqliteFixture } from './storage-fixture.ts';
import { parseCopies } from '../src/features/trials/data/damaged.ts';

// Made-up numbers throughout. Sydney is UTC+11 in December.
const TZ = 'Australia/Sydney';
const TODAY = '2026-12-12';
// Local midday of a day, as an instant.
const midday = (day: string) => `${day}T01:00:00.000Z`; // 12:00 in Sydney in December
const record = (exerciseName: string, estimated1rm: number, day: string) => ({ exerciseName, estimated1rm, achievedAt: midday(day) });

test('the trial is registered and starts off like every trial', () => {
  assert.ok(TRIAL_IDS.includes('main-lifts'));
  assert.equal(trialById('main-lifts')?.screen, 'more-trial-main-lifts');
});

test('a lift gets its level from the best record in the last 12 months against body weight', () => {
  const rows = liftRows(
    [record('Bench Press', 100, '2026-11-01'), record('Barbell Back Squat', 140, '2026-10-01')],
    'male',
    80,
    TODAY,
    TZ,
  );
  assert.deepEqual(
    rows.map((row) => [row.lift, row.result.level]),
    [
      ['squat', 'Intermediate'], // 140 / 80 = 1.75×, exactly the Intermediate multiple
      ['bench-press', 'Intermediate'], // 100 / 80 = 1.25×, exactly the Intermediate multiple
    ],
  );
  assert.equal(rows[1].exerciseName, 'Bench Press');
});

test('the window is 12 months back from the local day: the day itself counts, the day before it does not', () => {
  assert.equal(LEVEL_WINDOW_DAYS, 365);
  const inside = liftRows([record('Deadlift', 160, '2025-12-12')], 'male', 80, TODAY, TZ);
  const outside = liftRows([record('Deadlift', 160, '2025-12-11')], 'male', 80, TODAY, TZ);
  assert.equal(inside.length, 1, 'exactly 365 days back is in');
  assert.equal(outside.length, 0, '366 days back is out');
});

test('the day of a record is the local day, not the UTC day', () => {
  // 13:30 UTC on 11 Dec is 00:30 on 12 Dec in Sydney: today. The window's first day works the same way.
  const late = { exerciseName: 'Deadlift', estimated1rm: 160, achievedAt: '2026-12-11T13:30:00.000Z' };
  assert.equal(liftRows([late], 'male', 80, TODAY, TZ).length, 1);
  const tomorrow = { exerciseName: 'Deadlift', estimated1rm: 160, achievedAt: '2026-12-12T13:30:00.000Z' };
  assert.equal(liftRows([tomorrow], 'male', 80, TODAY, TZ).length, 0, 'a record dated after today is not counted');
  const firstDay = { exerciseName: 'Deadlift', estimated1rm: 160, achievedAt: '2025-12-11T13:30:00.000Z' };
  assert.equal(liftRows([firstDay], 'male', 80, TODAY, TZ).length, 1, '00:30 on 12 Dec 2025 local is the first day in the window');
});

test('only a lift with a published standard is shown, and only its exact name', () => {
  const rows = liftRows(
    [
      record('Front Barbell Squat', 150, '2026-11-01'),
      record('Romanian Deadlift', 150, '2026-11-01'),
      record('Pull-up', 12, '2026-11-01'),
      record('Overhead Press', 60, '2026-11-01'),
    ],
    'female',
    60,
    TODAY,
    TZ,
  );
  assert.deepEqual(rows.map((row) => row.lift), ['overhead-press']);
});

test('the best of two names for one lift counts, and a deload’s zero or a bad date does not', () => {
  const rows = liftRows(
    [
      record('Bench Press', 90, '2026-10-01'),
      record('Barbell Bench Press', 100, '2026-11-01'),
      record('Deadlift', 0, '2026-11-01'),
      { exerciseName: 'Squat', estimated1rm: 120, achievedAt: 'not a date' },
    ],
    'male',
    80,
    TODAY,
    TZ,
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].oneRmKg, 100);
  assert.equal(rows[0].exerciseName, 'Barbell Bench Press');
});

test('the level at each boundary, with the words shown for it', () => {
  const at = (ratio: number) => strengthLevel('squat', 'male', ratio * 100, 100)!;
  assert.equal(levelText(at(1.25)), 'Novice', 'exactly at the Novice multiple');
  assert.equal(levelText(at(1.2499)), 'Beginner', 'just under it');
  assert.equal(levelText(at(0.5)), 'Below Beginner');
  assert.equal(levelText(at(4)), 'Elite', 'above Elite');
  assert.equal(at(4).next, null);
  assert.equal(ratioText(1.4), '1.40× body weight');
});

test('no body weight, no lifts and an unknown lift leave no rows', () => {
  assert.deepEqual(liftRows([], 'male', 80, TODAY, TZ), []);
  assert.deepEqual(liftRows([record('Bench Press', 100, '2026-11-01')], 'male', 0, TODAY, TZ), [], 'no body weight is no level');
});

test('the phone’s answer on sex is kept per account, survives a restart and is never anything but male or female', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = await createLocalStorage(db.database);
  const one = storage.account('https://example.com', 'one');
  const two = storage.account('https://example.com', 'two');
  assert.equal(await readSexAnswer(one), null, 'nothing is asked as answered');
  await saveSexAnswer(one, 'female');
  assert.equal(await readSexAnswer(one), 'female');
  assert.equal(await readSexAnswer(two), null, 'another account does not see it');
  // A restart: the same database read through a new store.
  const reopened = (await createLocalStorage(db.database)).account('https://example.com', 'one');
  assert.equal(await readSexAnswer(reopened), 'female');
  await one.set(STRENGTH_SEX_KEY, 'other');
  // #4828: a value that is neither answer is damaged, not "not answered": it is kept, and the read says so.
  await assert.rejects(readSexAnswer(one), /could not be parsed/);
  assert.equal(await one.get(STRENGTH_SEX_KEY), 'other', 'the value is left as it was');
  assert.deepEqual(parseCopies(await one.get(`${STRENGTH_SEX_KEY}.damaged`)).map((c) => c.raw), ['other'], 'and a copy is kept');
});

test('the screen reads through the gate, asks once, shows a failed read as a failure, and nothing else reads levels', () => {
  const dir = join(import.meta.dirname, '../src');
  const screen = readFileSync(join(dir, 'features/trials/screens/MainLiftsTrialScreen.tsx'), 'utf8');
  assert.match(screen, /records\.error \? \(\s*<ReadFailedCard failure=\{[^}]*\} title="Couldn’t load your lifts"/, 'a failed read is not "no lifts"');
  assert.match(screen, /!body\.data\s*\? 'Your body weight could not be read/, 'nor "no weigh-in"');
  assert.doesNotMatch(screen, /records\??\.data\??\.records \?\? \[\]/, 'a failed read is never read as no records');
  assert.match(readFileSync(join(dir, 'features/trials/components/SexQuestion.tsx'), 'utf8'), /Your answer stays on this phone/);
  const shared = readFileSync(join(import.meta.dirname, '../../packages/shared/src/health/strength-standards.ts'), 'utf8');
  assert.match(shared, /strengthlevel\.com/, 'the table cites its source');
  // Nothing reads the levels: no other file imports the standards or the trial's data.
  const importers = ['health', 'home', 'coach', 'programs', 'workouts', 'progress', 'rewards'].flatMap((feature) =>
    readSource(join(dir, 'features', feature)).filter((file) => /strength-standards|strength-trial/.test(readFileSync(file, 'utf8'))),
  );
  assert.deepEqual(importers, []);
});

function readSource(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === 'node_modules' || name === '__tests__' || name === '__check_fixture__') return [];
    const path = join(dir, name);
    return statSync(path).isDirectory() ? readSource(path) : /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

test('the body read is the overview Profile reads, so turning the trial off leaves nothing of its own behind (#4627 review)', () => {
  const screen = readFileSync(join(import.meta.dirname, '../src/features/trials/screens/MainLiftsTrialScreen.tsx'), 'utf8');
  assert.match(screen, /useTrialResource\(bodyOverviewSpec\(today\), gate\)/);
  assert.doesNotMatch(screen, /\bbodySpec\(/);
  const profile = readFileSync(join(import.meta.dirname, '../src/features/settings/components/ProfileOverview.tsx'), 'utf8');
  assert.match(profile, /bodyOverviewSpec\(/, 'the app itself reads this view');
});


test('the answer is held for the session and can be changed (#4713)', async (t) => {
  const { clearHeldSexAnswers, clearSexAnswer, heldSexAnswer, holdSexAnswer } = await import(
    '../src/features/trials/data/strength-trial.ts'
  );
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = await createLocalStorage(db.database);
  const one = storage.account('https://example.com', 'one');
  t.after(clearHeldSexAnswers);
  assert.equal(heldSexAnswer('a'), undefined, 'not read yet is not "none given"');
  holdSexAnswer('a', 'female');
  assert.equal(heldSexAnswer('a'), 'female', 'a repeat visit paints from memory, with no skeleton');
  assert.equal(heldSexAnswer('b'), undefined, 'another account does not see it');
  assert.equal(heldSexAnswer(null), undefined);
  // Change table: the answer is forgotten here and on the phone, so the question is asked again.
  await saveSexAnswer(one, 'male');
  await clearSexAnswer(one);
  holdSexAnswer('a', null);
  assert.equal(await readSexAnswer(one), null);
  assert.equal(heldSexAnswer('a'), null);
  await saveSexAnswer(one, 'female');
  assert.equal(await readSexAnswer(one), 'female', 'and a new pick is kept');
});
