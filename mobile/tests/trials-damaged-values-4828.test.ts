import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { createElement } from 'react';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control, phone } from './fixtures/trials-stored-stubs.ts';
import { TRIALS_KEY, clearHeldTrialState } from '../src/features/trials/data/trial-state.ts';
import { damagedKey, DamagedValueError, parseCopies } from '../src/features/trials/data/damaged.ts';
import { BEDTIME_KEY, readBedtime } from '../src/features/trials/data/bedtime-plan.ts';
import { CHECKLIST_KEY, readChecklist } from '../src/features/trials/data/checklist.ts';
import { NOTES_KEY, readNotes } from '../src/features/trials/data/day-notes.ts';
import { EXPERIMENT_KEY } from '../src/features/trials/data/experiment.ts';
import { LIFT_TARGETS_KEY, readTargets } from '../src/features/trials/data/lift-targets.ts';
import { MILESTONES_SEEN_KEY, readSeen } from '../src/features/trials/data/milestones.ts';
import { PLANNER_KEY, readPlanner } from '../src/features/trials/data/pace-planner.ts';
import { PROTEIN_THRESHOLD_KEY, readThreshold } from '../src/features/trials/data/protein-meals.ts';
import { SLEEP_NEED_KEY } from '../src/features/trials/data/sleep-debt.ts';
import { STRENGTH_SEX_KEY, readSexAnswer } from '../src/features/trials/data/strength-trial.ts';
import { LADDER_KEY, readLadder } from '../src/features/trials/data/warmup-ladder.ts';
import { WEEKLY_REMINDER_KEY, readWeeklyReminder } from '../src/features/trials/data/weekly-reminder.ts';
import { WEEKLY_TARGETS_KEY, readWeeklyTargets } from '../src/features/trials/data/weekly-targets.ts';

// #4828: a stored value that reads but does not parse is kept, not replaced. Rendered and running hooks, over a
// phone whose storage is a plain map.
const stubs = here('./trials-guard-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const STORE = ['../../../core/storage/StorageProvider', '../../account/AccountProvider'];
const UI = '../../../shared/ui';
const dom = await loadDom([
  { from: src('data/useTrials.ts'), to: stubs, specifiers: [...STORE, '../../workouts/data/WorkoutDataProvider', './trial-resources'] },
  ...['useTrialStored', 'useExperiment', 'useSleepNeed', 'useStrengthSex', 'useProteinThreshold'].map((hook) => ({ from: src(`data/${hook}.ts`), to: stubs, specifiers: STORE })),
  { from: src('components/TrialSwitchGuard.tsx'), to: stubs, specifiers: [UI, '../../../shared/theme/ThemeProvider'] },
  { from: src('components/StoredFailedCard.tsx'), to: stubs, specifiers: [UI] },
  { from: src('components/StartAgain.tsx'), to: stubs, specifiers: [UI] },
]);
const { useTrials } = await import('../src/features/trials/data/useTrials.ts');
const { useTrialStored, clearHeldTrialStored } = await import('../src/features/trials/data/useTrialStored.ts');
const { useExperiment } = await import('../src/features/trials/data/useExperiment.ts');
const { useSleepNeed } = await import('../src/features/trials/data/useSleepNeed.ts');
const { useStrengthSex } = await import('../src/features/trials/data/useStrengthSex.ts');
const { useProteinThreshold } = await import('../src/features/trials/data/useProteinThreshold.ts');
const { TrialSwitchGuard } = await import('../src/features/trials/components/TrialSwitchGuard.tsx');
const { clearHeldExperiments } = await import('../src/features/trials/data/experiment.ts');

const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const settle = () => dom.act(async () => dom.wait(20));
const BROKEN = '{"half": [1, 2';
const copiesOf = (key: string) => parseCopies(phone.get(damagedKey(key)) ?? null).map((c) => c.raw);
const scoped = { get: async (k: string) => phone.get(k) ?? null, set: async (k: string, v: string) => void phone.set(k, v), remove: async (k: string) => void phone.delete(k) };

beforeEach(() => {
  phone.clear();
  control.down = false;
  control.sets = 0;
  control.removes = 0;
  clearHeldTrialState();
  clearHeldTrialStored();
  clearHeldExperiments();
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

// Every reader, one per key family: the value stays, a copy is kept, and the read says it is damaged.
const READERS: [string, string, (s: typeof scoped) => Promise<unknown>, string][] = [
  ['bedtime', BEDTIME_KEY, readBedtime, BROKEN],
  ['checklist', CHECKLIST_KEY, readChecklist, BROKEN],
  ['day notes', NOTES_KEY, readNotes, BROKEN],
  ['lift targets', LIFT_TARGETS_KEY, readTargets, BROKEN],
  ['milestones', MILESTONES_SEEN_KEY, readSeen, BROKEN],
  ['pace planner', PLANNER_KEY, readPlanner, BROKEN],
  ['warm-up ladder', LADDER_KEY, readLadder, BROKEN],
  ['weekly targets', WEEKLY_TARGETS_KEY, readWeeklyTargets, BROKEN],
  ['weekly reminder', WEEKLY_REMINDER_KEY, readWeeklyReminder, BROKEN],
  ['strength table (plain text)', STRENGTH_SEX_KEY, readSexAnswer, 'unsure'],
  ['protein amount (plain text)', PROTEIN_THRESHOLD_KEY, readThreshold, 'lots'],
];
for (const [name, key, read, bad] of READERS) {
  test(`${name}: a value that does not parse throws, is kept under .damaged, and is never replaced`, async () => {
    phone.set(key, bad);
    await assert.rejects(read(scoped), (error) => error instanceof DamagedValueError && error.storageKey === key);
    assert.equal(phone.get(key), bad, 'the value is exactly as it was');
    assert.deepEqual(copiesOf(key), [bad], 'a raw copy is kept');
  });
}
test('two different damaged values in turn keep both, newest first, and a repeat read writes nothing', async () => {
  phone.set(LIFT_TARGETS_KEY, BROKEN);
  await assert.rejects(readTargets(scoped));
  await assert.rejects(readTargets(scoped));
  const writes = control.sets;
  await assert.rejects(readTargets(scoped));
  assert.equal(control.sets, writes, 'a raw value already in the copies is not written again');
  phone.set(LIFT_TARGETS_KEY, '{"other": [');
  await assert.rejects(readTargets(scoped));
  assert.deepEqual(copiesOf(LIFT_TARGETS_KEY), ['{"other": [', BROKEN]);
  for (const n of [1, 2, 3]) {
    phone.set(LIFT_TARGETS_KEY, `{"n": [${n}`);
    await assert.rejects(readTargets(scoped));
  }
  assert.equal(copiesOf(LIFT_TARGETS_KEY).length, 3, 'at most three are kept');
  assert.equal(copiesOf(LIFT_TARGETS_KEY)[0], '{"n": [3');
});
test('a value that parses, and a key with nothing in it, read as before', async () => {
  assert.deepEqual(await readTargets(scoped), {});
  phone.set(LIFT_TARGETS_KEY, JSON.stringify({ squat: { kind: 'weight', kg: 100 } }));
  assert.deepEqual(await readTargets(scoped), { squat: { kind: 'weight', kg: 100 } });
  assert.equal(phone.has(damagedKey(LIFT_TARGETS_KEY)), false);
});

type Probe = { current: any };
function mount(hook: () => unknown, probe: Probe) {
  const Part = () => {
    probe.current = hook();
    return createElement('p', null, 'x');
  };
  return dom.act(async () => dom.root.render(createElement(Part)));
}

test('useTrialStored: a damaged value fails the read, refuses a change, and Start again clears only that key', async () => {
  phone.set(LIFT_TARGETS_KEY, BROKEN);
  const probe: Probe = { current: null };
  await mount(() => useTrialStored(LIFT_TARGETS_KEY, readTargets, async (s, v) => s.set(LIFT_TARGETS_KEY, JSON.stringify(v)), () => ({})), probe);
  await settle();
  assert.equal(probe.current.failed, true);
  assert.equal(typeof probe.current.startAgain, 'function');
  await dom.act(async () => probe.current.change({ squat: { kind: 'weight', kg: 90 } }));
  assert.equal(control.sets, 1, 'only the .damaged copy was written');
  assert.equal(phone.get(LIFT_TARGETS_KEY), BROKEN, 'no write before the person chooses to start again');
  await dom.act(async () => probe.current.startAgain());
  await settle();
  assert.equal(phone.has(LIFT_TARGETS_KEY), false);
  assert.deepEqual(copiesOf(LIFT_TARGETS_KEY), [BROKEN], 'the copy stays');
  assert.equal(probe.current.failed, false);
  assert.equal(probe.current.loaded, true);
});

test('useTrialStored: a storage that cannot answer is a failed read without a Start again', async () => {
  phone.set(LIFT_TARGETS_KEY, BROKEN);
  control.down = true;
  const probe: Probe = { current: null };
  await mount(() => useTrialStored(LIFT_TARGETS_KEY, readTargets, async () => {}, () => ({})), probe);
  await settle();
  assert.equal(probe.current.failed, true);
  assert.equal(probe.current.startAgain, undefined);
  assert.equal(phone.has(damagedKey(LIFT_TARGETS_KEY)), false);
});

test('useTrials: damaged switches are kept as they are; Start again turns every Trial off and leaves the copy', async () => {
  phone.set(TRIALS_KEY, BROKEN);
  const probe: Probe = { current: null };
  await mount(() => useTrials(), probe);
  await settle();
  assert.equal(probe.current.readFailed, true);
  assert.equal(probe.current.state, null);
  await dom.act(async () => probe.current.change('sleep-debt', { on: true }));
  await settle();
  assert.equal(phone.get(TRIALS_KEY), BROKEN, 'a change does not replace them');
  await dom.act(async () => probe.current.startAgain());
  await settle();
  assert.equal(phone.has(TRIALS_KEY), false);
  assert.deepEqual(copiesOf(TRIALS_KEY), [BROKEN]);
  assert.equal(probe.current.readFailed, false);
  assert.equal(probe.current.state['sleep-debt'].on, false);
});

const HOOKS: [string, string, () => unknown][] = [
  ['useExperiment', EXPERIMENT_KEY, () => useExperiment()],
  ['useSleepNeed', SLEEP_NEED_KEY, () => useSleepNeed('2026-12-15')],
  ['useStrengthSex', STRENGTH_SEX_KEY, () => useStrengthSex()],
  ['useProteinThreshold', PROTEIN_THRESHOLD_KEY, () => useProteinThreshold()],
];
for (const [name, key, hook] of HOOKS) {
  test(`${name}: a damaged value reads as failed with Start again, and the key is untouched until it is used`, async () => {
    phone.set(key, key === STRENGTH_SEX_KEY || key === PROTEIN_THRESHOLD_KEY ? 'unsure' : BROKEN);
    const before = phone.get(key);
    const probe: Probe = { current: null };
    await mount(hook, probe);
    await settle();
    assert.equal(probe.current.failed ?? probe.current.readFailed, true);
    assert.equal(typeof probe.current.startAgain, 'function');
    assert.equal(phone.get(key), before);
    await dom.act(async () => probe.current.startAgain());
    await settle();
    assert.equal(phone.has(key), false);
    assert.deepEqual(copiesOf(key), [before]);
    assert.equal(probe.current.failed ?? probe.current.readFailed, false);
  });
}

test('a Trial screen with damaged switches says so, and Start again waits for a confirm before it removes anything', async () => {
  phone.set(TRIALS_KEY, BROKEN);
  await dom.act(async () => dom.root.render(createElement(TrialSwitchGuard, { screen: 'more-trial-sleep-debt', onBack: () => {} }, createElement('p', null, 'the trial'))));
  await settle();
  assert.match(text(), /damaged/);
  assert.doesNotMatch(text(), /the trial/);
  await dom.click('Start again');
  assert.equal(phone.get(TRIALS_KEY), BROKEN, 'asking is not doing');
  assert.equal(control.removes, 0);
  await dom.click('Keep it');
  assert.equal(phone.get(TRIALS_KEY), BROKEN);
  await dom.click('Start again');
  const buttons = [...doc().querySelectorAll('[data-ui=Confirm] button')];
  await dom.act(async () => buttons[0]!.dispatchEvent(new (globalThis as any).window.MouseEvent('click', { bubbles: true })));
  await settle();
  assert.equal(phone.has(TRIALS_KEY), false);
  assert.deepEqual(copiesOf(TRIALS_KEY), [BROKEN]);
  assert.match(text(), /the trial/);
});

// Review round 1: a value that parses but has the wrong shape, or that the reader only partly holds, is kept too.
const WRONG_SHAPES = ['"x"', '123', '[1,2,3]', '{"zzz":1}', '{"v":99}', 'null', 'true'];
const PARTLY: [string, string, (s: typeof scoped) => Promise<unknown>, string][] = [
  ['lift targets', LIFT_TARGETS_KEY, readTargets, JSON.stringify({ squat: { kind: 'weight', kg: 100 }, bench: { kind: 'weight', kg: -4 } })],
  ['day notes', NOTES_KEY, readNotes, JSON.stringify({ tags: ['a'], days: { '2026-12-01': { note: 'x', tags: [] }, bad: { note: 'y' } } })],
  ['weekly targets', WEEKLY_TARGETS_KEY, readWeeklyTargets, JSON.stringify({ sessions: 3, extra: 'dropped' })],
  ['trial switches', TRIALS_KEY, async (s) => (await import('../src/features/trials/data/trial-state.ts')).readTrialState(s), JSON.stringify({ 'sleep-debt': { on: true, lastOpened: null, verdict: null, note: '' }, 'no-such-trial': { on: true } })],
];
const FAMILIES: [string, string, (s: typeof scoped) => Promise<unknown>][] = [
  ['bedtime', BEDTIME_KEY, readBedtime], ['checklist', CHECKLIST_KEY, readChecklist], ['day notes', NOTES_KEY, readNotes],
  ['lift targets', LIFT_TARGETS_KEY, readTargets], ['milestones', MILESTONES_SEEN_KEY, readSeen], ['pace planner', PLANNER_KEY, readPlanner],
  ['warm-up ladder', LADDER_KEY, readLadder], ['weekly targets', WEEKLY_TARGETS_KEY, readWeeklyTargets], ['weekly reminder', WEEKLY_REMINDER_KEY, readWeeklyReminder],
  ['trial switches', TRIALS_KEY, async (s) => (await import('../src/features/trials/data/trial-state.ts')).readTrialState(s)],
];
for (const [name, key, read] of FAMILIES) {
  test(`${name}: a value of the wrong shape loads as empty, is left in place, and a copy is kept`, async () => {
    for (const raw of WRONG_SHAPES) {
      if (raw === 'null' && key === WEEKLY_REMINDER_KEY) continue; // `null` is how "no reminder" is stored
      phone.clear();
      phone.set(key, raw);
      await read(scoped);
      assert.equal(phone.get(key), raw, 'the value itself is not touched');
      assert.deepEqual(copiesOf(key), [raw], `copy of ${raw}`);
    }
  });
  test(`${name}: an empty object or array, and nothing at all, make no copy`, async () => {
    for (const raw of ['{}', '[]', null]) {
      phone.clear();
      if (raw !== null) phone.set(key, raw);
      await read(scoped);
      assert.equal(phone.has(damagedKey(key)), false);
    }
  });
}
for (const [name, key, read, raw] of PARTLY) {
  test(`${name}: a partly valid value keeps its raw text when entries are dropped`, async () => {
    phone.set(key, raw);
    await read(scoped);
    assert.deepEqual(copiesOf(key), [raw]);
    assert.equal(phone.get(key), raw);
  });
}
test('a value the app writes round-trips: no copy, whatever the key order or spacing', async () => {
  const value = { squat: { kind: 'weight', kg: 100 } };
  phone.set(LIFT_TARGETS_KEY, JSON.stringify(value, null, 2));
  assert.deepEqual(await readTargets(scoped), value);
  assert.equal(phone.has(damagedKey(LIFT_TARGETS_KEY)), false);
  const { defaultTrialState, readTrialState } = await import('../src/features/trials/data/trial-state.ts');
  phone.set(TRIALS_KEY, JSON.stringify(defaultTrialState()));
  await readTrialState(scoped);
  assert.equal(phone.has(damagedKey(TRIALS_KEY)), false);
});
test('useTrialStored: with a wrong-shape value the screen loads, and the first change writes the copy before the new value', async () => {
  const raw = '{"zzz":1}';
  phone.set(LIFT_TARGETS_KEY, raw);
  const order: string[] = [];
  const set = phone.set.bind(phone);
  phone.set = (k: string, v: string) => (order.push(k), set(k, v));
  try {
    const probe: Probe = { current: null };
    await mount(() => useTrialStored(LIFT_TARGETS_KEY, readTargets, async (s, v) => s.set(LIFT_TARGETS_KEY, JSON.stringify(v)), () => ({})), probe);
    await settle();
    assert.equal(probe.current.failed, false);
    assert.equal(probe.current.loaded, true);
    await dom.act(async () => probe.current.change({ squat: { kind: 'weight', kg: 90 } }));
    await settle();
    assert.deepEqual(order, [damagedKey(LIFT_TARGETS_KEY), LIFT_TARGETS_KEY]);
    assert.deepEqual(copiesOf(LIFT_TARGETS_KEY), [raw]);
    assert.equal(phone.get(LIFT_TARGETS_KEY), JSON.stringify({ squat: { kind: 'weight', kg: 90 } }));
  } finally {
    phone.set = set;
  }
});
test('useTrials: a partly valid switches value keeps its copy before the first switch is changed', async () => {
  const raw = JSON.stringify({ 'sleep-debt': { on: true, lastOpened: null, verdict: null, note: '' }, 'no-such-trial': { on: true } });
  phone.set(TRIALS_KEY, raw);
  const probe: Probe = { current: null };
  await mount(() => useTrials(), probe);
  await settle();
  assert.equal(probe.current.readFailed, false);
  await dom.act(async () => probe.current.change('sleep-debt', { on: false }));
  await settle();
  assert.deepEqual(copiesOf(TRIALS_KEY), [raw]);
  assert.equal(JSON.parse(phone.get(TRIALS_KEY)!)['sleep-debt'].on, false);
});

// #4612: a build that joined more Trials can leave whole records this one does not know, after a rollback.
test('a whole record under an id this build does not know is kept as stored and spends no copy slot', async () => {
  const { updateTrial } = await import('../src/features/trials/data/trial-state.ts');
  const { TRIAL_IDS } = await import('../src/features/trials/registry.ts');
  const damaged = JSON.stringify({ [TRIAL_IDS[0]]: 'typed text in a damaged place' });
  phone.set(TRIALS_KEY, damaged);
  await updateTrial(scoped as never, TRIAL_IDS[1], { on: true });
  assert.deepEqual(copiesOf(TRIALS_KEY), [damaged]);

  const later = { on: true, lastOpened: '2026-12-02', verdict: 'keep', note: 'from a later build' };
  phone.set(TRIALS_KEY, JSON.stringify({ ...JSON.parse(phone.get(TRIALS_KEY)!), 'later-joined': later }));
  for (const note of ['h', 'he', 'hel', 'hell', 'hello']) await updateTrial(scoped as never, TRIAL_IDS[1], { note });
  assert.deepEqual(copiesOf(TRIALS_KEY), [damaged], 'the genuine damaged copy is still there, alone');
  assert.deepEqual(JSON.parse(phone.get(TRIALS_KEY)!)['later-joined'], later);
});
