import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { TRIAL_IDS } from '../src/features/trials/registry.ts';
import { SAVES_NOTHING_NOTE, SWITCH_OFF_NOTE, switchOffNoteFor } from '../src/features/trials/data/trial-switch.ts';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import {
  DELETE_NEED_CONFIRM,
  SLEEP_NEED_KEY,
  parseNeed,
  readNeed,
  removeNeed,
  saveNeed,
} from '../src/features/trials/data/sleep-debt.ts';
import { LIFT_TARGETS_KEY } from '../src/features/trials/data/lift-targets.ts';
import { sqliteFixture } from './storage-fixture.ts';

const src = (path: string) => readFileSync(new URL(`../src/features/trials/${path}`, import.meta.url), 'utf8');

test('the Trials that keep a typed or chosen value say so, in the same words as the others', () => {
  for (const id of ['self-experiments', 'protein-by-meal', 'strength-levels', 'big-three-dots', 'sleep-debt'] as const) {
    assert.match(switchOffNoteFor(id), /^Turning this off keeps /, id);
    assert.doesNotMatch(switchOffNoteFor(id), /clears/, id);
  }
  assert.match(switchOffNoteFor('sleep-debt'), /Delete my sleep need/);
});

test('a Trial with nothing to clear and nothing typed does not say it clears', () => {
  for (const id of ['plate-loader', 'sleep-regularity', 'rep-range-records', 'record-age', 'reps-lost', 'volume-records'] as const) {
    assert.deepEqual(TRIAL_VIEWS[id](), [], id);
    assert.equal(switchOffNoteFor(id), SAVES_NOTHING_NOTE, id);
  }
  assert.doesNotMatch(SAVES_NOTHING_NOTE, /clears/);
});

test('no card says "clears" unless it has saved views to clear, and no typed-value Trial says it', () => {
  for (const id of TRIAL_IDS) {
    const note = switchOffNoteFor(id);
    if (note === SWITCH_OFF_NOTE) assert.ok(TRIAL_VIEWS[id]().length > 0, `${id} says "clears" with nothing to clear`);
  }
});

test('switching off asks nothing and removes nothing the person typed', () => {
  const hub = src('screens/TrialsScreen.tsx');
  assert.doesNotMatch(hub, /askOff|TrialSwitchOffConfirm|switchAction/);
  const hook = src('data/useTrials.ts');
  assert.doesNotMatch(hook, /\.remove\(|clearHeldSleepNeed|SLEEP_NEED_KEY/);
  const switchFile = src('data/trial-switch.ts');
  assert.doesNotMatch(switchFile, /switchOffConfirm|switchOffNeedsConfirm|sleep target you typed is deleted/);
});

test('"Delete my sleep need" removes only the sleep need, and only on the person’s confirmed delete', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const scoped = (await createLocalStorage(db.database)).account('https://example.com', 'one');
  await saveNeed(scoped, { ...parseNeed(null), needMinutes: 480 });
  await scoped.set(LIFT_TARGETS_KEY, '{"squat":{"kind":"weight","kg":150}}');
  assert.equal((await readNeed(scoped)).needMinutes, 480);
  await removeNeed(scoped);
  assert.equal(await scoped.get(SLEEP_NEED_KEY), null);
  assert.equal((await readNeed(scoped)).needMinutes, null);
  assert.equal(await scoped.get(LIFT_TARGETS_KEY), '{"squat":{"kind":"weight","kg":150}}', 'no other key is touched');
  assert.equal(DELETE_NEED_CONFIRM.confirm, 'Delete my sleep need');
});

test('the screen has the button with an in-screen confirm, reachable while the Trial is off', () => {
  const screen = src('screens/SleepDebtTrialScreen.tsx');
  assert.match(screen, /<AppButton title="Delete my sleep need" variant="danger"/);
  assert.match(screen, /<ConfirmationCard[\s\S]*DELETE_NEED_CONFIRM\.confirm/);
  assert.match(screen, /shown === 'off' \? \(\s*<>\s*<TrialOff \/>\s*\{deleteNeed\}/);
  assert.match(screen, /onConfirm=\{\(\) => \{\s*need\.deleteNeed\(\)/);
  assert.match(src('data/useSleepNeed.ts'), /removeNeed\(scoped\)/);
  assert.doesNotMatch(src('data/trial-resources.ts'), /stay on the phone under the trial's own key\.\n/);
});
