import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import {
  DEFAULT_LADDER,
  LADDER_KEY,
  defaultLadder,
  draftsFrom,
  ladderFromDrafts,
  parseLadder,
  readLadder,
  saveLadder,
  warmupLadder,
} from '../src/features/trials/data/warmup-ladder.ts';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { switchOffNoteFor } from '../src/features/trials/data/trial-switch.ts';
import { TRIALS } from '../src/features/trials/registry.ts';
import { sqliteFixture } from './storage-fixture.ts';

const rows = (working: number, unit: 'kg' | 'lb', bar: number, steps = DEFAULT_LADDER) => {
  const ladder = warmupLadder(working, unit, bar, steps);
  assert.equal(ladder.kind, 'rows');
  return ladder.kind === 'rows' ? ladder : null!;
};

test('kilograms: the default ladder on 100 kg, rounded to 2.5 kg and built from plates', () => {
  const ladder = rows(100, 'kg', 20);
  assert.equal(ladder.summary, '40% × 8, 60% × 5, 75% × 3, 90% × 1');
  assert.deepEqual(ladder.rows.map((r) => r.weight), [40, 60, 75, 90]);
  assert.deepEqual(ladder.rows.map((r) => r.value), ['40 kg', '60 kg', '75 kg', '90 kg']);
  assert.equal(ladder.rows[0].plates, '10 kg', '40 kg on a 20 kg bar is a 10 kg plate a side');
  assert.equal(ladder.rows[2].plates, '25 kg + 2.5 kg');
  assert.match(ladder.rows[0].label, /^40 percent, 8 reps: 40 kg\. Plates per side: 10 kg$/);
  assert.match(ladder.rows[3].label, /^90 percent, 1 rep: 90 kg/);
});

test('every weight is a load the plates can make, whatever the working weight', () => {
  for (const working of [43, 57.3, 101.1, 187.5, 300, 999]) {
    for (const row of rows(working, 'kg', 20).rows) {
      assert.equal((row.weight - 20) % 2.5, 0, `${working}: ${row.weight}`);
      assert.ok(row.weight >= 20);
    }
  }
});

test('pounds: rounded to 5 lb on a 45 lb bar', () => {
  const ladder = rows(225, 'lb', 45);
  assert.deepEqual(ladder.rows.map((r) => r.weight), [90, 135, 170, 205]);
  assert.equal(ladder.rows[0].value, '90 lb');
  assert.equal(ladder.rows[0].plates, '2 × 10 lb + 2.5 lb', 'plates are the Plate loader’s');
  for (const row of ladder.rows) assert.equal(row.weight % 5, 0);
});

test('a weight below the bar becomes the empty bar, and a working weight at or under the bar has no ladder', () => {
  const light = rows(30, 'kg', 20);
  assert.equal(light.rows[0].weight, 20, '40% of 30 is 12 kg: the empty bar');
  assert.equal(light.rows[0].barOnly, true);
  assert.equal(light.rows[0].plates, 'No plates, the bar alone');
  assert.equal(light.rows[3].barOnly, false, '90% of 30 is 27 kg, which is rounded to 27.5');
  assert.equal(light.rows[3].weight, 27.5);
  for (const working of [20, 15, 0]) {
    const none = warmupLadder(working, 'kg', 20, DEFAULT_LADDER);
    assert.equal(none.kind, 'too-light');
  }
  assert.match((warmupLadder(40, 'lb', 45, DEFAULT_LADDER) as { message: string }).message, /empty bar, 45 lb/);
});

test('a ladder the person changed gives different rows, and is kept', () => {
  const mine = [{ percent: 50, reps: 10 }, { percent: 85, reps: 2 }];
  const ladder = rows(100, 'kg', 20, mine);
  assert.equal(ladder.summary, '50% × 10, 85% × 2');
  assert.deepEqual(ladder.rows.map((r) => r.weight), [50, 85]);
  assert.deepEqual(parseLadder(JSON.stringify(mine)), mine);
});

test('typed rows are saved only when every one is a whole, in-range step', () => {
  assert.deepEqual(ladderFromDrafts(draftsFrom(DEFAULT_LADDER)), DEFAULT_LADDER);
  for (const bad of [
    [{ percent: '', reps: '5' }],
    [{ percent: '5', reps: '5' }],
    [{ percent: '101', reps: '5' }],
    [{ percent: '60', reps: '0' }],
    [{ percent: '60', reps: '31' }],
    [{ percent: '60.5', reps: '5' }],
    [{ percent: '-60', reps: '5' }],
    [{ percent: '6e1', reps: '5' }],
    [{ percent: '60', reps: '5' }, { percent: 'x', reps: '5' }],
    [],
    Array.from({ length: 9 }, () => ({ percent: '60', reps: '5' })),
  ]) assert.equal(ladderFromDrafts(bad), null, JSON.stringify(bad));
  assert.equal(ladderFromDrafts(Array.from({ length: 8 }, () => ({ percent: '60', reps: '5' })))?.length, 8);
});

test('a damaged stored ladder reads as the default, never as weights', () => {
  for (const raw of [null, '', 'nope', '{}', '[]', '[{"percent":500,"reps":3}]', '[{"percent":"60","reps":3}]', JSON.stringify(Array(9).fill({ percent: 50, reps: 5 }))]) {
    assert.deepEqual(parseLadder(raw), defaultLadder(), String(raw));
  }
});

test('the ladder is kept per account and stays when the Trial is switched off', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const local = await createLocalStorage(db.database);
  const one = local.account('https://example.com', 'one');
  const two = local.account('https://example.com', 'two');
  assert.deepEqual(await readLadder(one), defaultLadder(), 'nothing saved: the default');
  await saveLadder(one, [{ percent: 55, reps: 6 }]);
  assert.deepEqual(await readLadder(one), [{ percent: 55, reps: 6 }]);
  assert.deepEqual(await readLadder(two), defaultLadder(), 'another account has its own');
  assert.deepEqual(TRIAL_VIEWS['plates-and-warm-up'](), [], 'the Trial has no saved view of its own to forget');
  const hook = readFileSync(new URL('../src/features/trials/data/useTrials.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(hook, /LADDER_KEY|warmup/i, 'switching off never removes the ladder');
  assert.equal(switchOffNoteFor('plates-and-warm-up'), 'Turning this off keeps your warm-up ladder on this phone.');
  assert.ok(LADDER_KEY.startsWith('trials.'));
});

test('the hub lists it, the screen says where the ladder lives, and every row reads whole', () => {
  assert.ok(TRIALS.some((t) => t.id === 'plates-and-warm-up' && t.screen === 'more-trial-plates-and-warm-up'));
  const screen = readFileSync(new URL('../src/features/trials/screens/PlatesAndWarmUpTrialScreen.tsx', import.meta.url), 'utf8');
  assert.match(screen, /LADDER_LOCAL_NOTE/);
  assert.match(screen, /accessible accessibilityLabel=\{row\.label\}/);
  assert.doesNotMatch(screen, /\.(post|put)\(|fetch\(/);
  assert.match(readFileSync(new URL('../src/features/trials/data/warmup-ladder.ts', import.meta.url), 'utf8'), /lost if the app is reinstalled/);
});
