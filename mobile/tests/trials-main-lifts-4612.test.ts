import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { shiftDateStr, todayInTz } from '@trainingai/shared/date-utils';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { asked, keyOf, phone, reads } from './fixtures/trials-cards-stubs.ts';
import { initialNavigation, push } from '../src/app/navigation/stack.ts';
import { bodyOverviewSpec, profileSpec } from '../src/features/health/data/models.ts';
import { exerciseHistorySpec, recordsSpec } from '../src/features/workouts/data/models.ts';
import { joinedScreen, trialById, trialByScreen, TRIAL_JOINS, TRIALS } from '../src/features/trials/registry.ts';

// #4612 group 1: seven lifting Trials are one screen, Main lifts. The hub lists it once, an old route opens it, and
// it shows each old figure for the chosen lift while reading only what is on screen.
const join = TRIAL_JOINS.find((entry) => entry.into === 'main-lifts')!;
const stubs = here('./trials-cards-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const SHARED = ['../../../shared/ui', '../../../shared/theme/ThemeProvider', '../data/useTrialResource', './StartAgain'];
const dom = await loadDom([
  {
    from: src('screens/MainLiftsTrialScreen.tsx'),
    to: stubs,
    specifiers: [...SHARED, '../../workouts/WorkoutProvider', '../../workouts/logging/WorkoutJournalProvider', '../data/useTrials', '../data/useStrengthSex', '../data/useTrialStored', '../components/TrialOff', '../components/SaveFailedNote', '../components/StoredFailedCard'],
  },
  ...['LiftTarget', 'LiftHistory', 'SexQuestion', 'BigThree', 'SpokenRow'].map((name) => ({ from: src(`components/${name}.tsx`), to: stubs, specifiers: SHARED })),
]);
const { MainLiftsTrialScreen } = await import('../src/features/trials/screens/MainLiftsTrialScreen.tsx');

const today = todayInTz('UTC');
const day = (back: number) => shiftDateStr(today, -back);
const put = (spec: { path: string; query?: Record<string, unknown> }, data: unknown) => reads.set(keyOf(spec), { data });
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().body.textContent ?? '';
const mount = async () => {
  await dom.act(async () => dom.root.render(dom.h(MainLiftsTrialScreen, { onBack: () => {} })));
  await dom.act(async () => dom.wait(10));
};
beforeEach(() => {
  reads.clear();
  asked.clear();
  phone.stored = null;
  phone.sex = 'male';
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('the hub lists Main lifts once, in place of the seven', () => {
  assert.equal(join.from.length, 7);
  assert.equal(TRIALS.filter((trial) => trial.id === 'main-lifts').length, 1);
  for (const old of join.from) assert.equal(trialById(old.id), null, old.id);
});

test('each old screen name opens the joined screen, and the stack holds only that', () => {
  for (const old of join.from) {
    assert.equal(joinedScreen(old.screen), 'more-trial-main-lifts', old.screen);
    assert.equal(trialByScreen(old.screen)?.id, 'main-lifts', old.screen);
    assert.equal(push(initialNavigation, { screen: old.screen } as never).stack.at(-1)!.screen, 'more-trial-main-lifts');
  }
  assert.equal(joinedScreen('more-devices'), 'more-devices');
});

test('the chosen lift shows its best, level, age of the best, target and rep-count records', async () => {
  put(recordsSpec, { records: [{ exerciseName: 'Back Squat', estimated1rm: 140, achievedAt: `${day(12)}T12:00:00.000Z` }] });
  put(bodyOverviewSpec(today), { latestWeightKg: 80 });
  put(profileSpec, { user: { sex: 'male' } });
  put(exerciseHistorySpec('Back Squat'), {
    entries: [{ date: `${day(12).replaceAll('-', '/')} 12:00`, sessionName: 'Legs', sets: 2, weightKg: [120, 110], reps: [5, 3], estimated1rm: 140, volume: 930, isDeload: false, rpeDelta: null }],
  });
  await mount();
  const tiles = [...doc().querySelectorAll('[data-kind=tile]')].map((tile) => [...tile.querySelectorAll('p')].map((p) => p.textContent));
  assert.deepEqual(tiles, [['Best max', '140 kg'], ['Level', 'Intermediate'], ['Since best', '12 days ago']]);
  for (const heading of ['Your target', 'Best at each rep count', 'More on this lift', 'Reps lost, first set to last']) assert.match(text(), new RegExp(heading));
  assert.match(text(), /1\.75× body weight/);
});

test('it reads the records, body weight, profile and one lift’s history: no friends, year of rows or other histories', async () => {
  put(recordsSpec, { records: [{ exerciseName: 'Back Squat', estimated1rm: 140, achievedAt: `${day(2)}T12:00:00.000Z` }, { exerciseName: 'Bench Press', estimated1rm: 90, achievedAt: `${day(2)}T12:00:00.000Z` }] });
  put(bodyOverviewSpec(today), { latestWeightKg: 80 });
  put(profileSpec, { user: { sex: 'male' } });
  put(exerciseHistorySpec('Back Squat'), { entries: [] });
  await mount();
  assert.deepEqual([...asked].sort(), [recordsSpec.path, bodyOverviewSpec(today).path, profileSpec.path, exerciseHistorySpec('Back Squat').path].sort());
});

test('a failed history read leaves the tiles and the target on the screen', async () => {
  put(recordsSpec, { records: [{ exerciseName: 'Back Squat', estimated1rm: 140, achievedAt: `${day(2)}T12:00:00.000Z` }] });
  put(bodyOverviewSpec(today), { latestWeightKg: 80 });
  put(profileSpec, { user: { sex: 'male' } });
  reads.set(keyOf(exerciseHistorySpec('Back Squat')), { error: 'offline' });
  await mount();
  assert.match(text(), /Couldn’t load squat/);
  assert.match(text(), /Best max/);
  assert.match(text(), /Your target/);
});

test('switching lifts leaves one target card, for the lift chosen', async () => {
  put(recordsSpec, { records: [{ exerciseName: 'Back Squat', estimated1rm: 140, achievedAt: `${day(2)}T12:00:00.000Z` }] });
  put(bodyOverviewSpec(today), { latestWeightKg: 80 });
  put(profileSpec, { user: { sex: 'male' } });
  put(exerciseHistorySpec('Back Squat'), { entries: [] });
  const errors: string[] = [];
  const error = console.error;
  console.error = (...args: unknown[]) => void errors.push(args.map(String).join(' '));
  try {
    await mount();
    const headings = () => [...doc().querySelectorAll('p')].filter((p) => p.textContent === 'Your target').length;
    for (const lift of ['Bench press', 'Deadlift', 'Squat', 'Bench press']) {
      await dom.click(lift);
      assert.equal(headings(), 1, lift);
      assert.match(text(), new RegExp(`Set a ${lift} target`));
    }
  } finally {
    console.error = error;
  }
  assert.deepEqual(errors.filter((line) => line.includes('same key')), []);
});

for (const [state, read] of [['still loading', { loading: true }], ['failed', { error: 'offline' }]] as const) {
  for (const [saved, stored] of [['no saved target', null], ['a saved target', { squat: { kind: 'weight', kg: 150 } }]] as const) {
    test(`with the records read ${state} and ${saved}, there is no target line`, async () => {
      reads.set(keyOf(recordsSpec), read);
      phone.stored = stored;
      await mount();
      assert.doesNotMatch(text(), /Your target|no record yet|no target set/);
    });
  }
}

const squat = () => put(recordsSpec, { records: [{ exerciseName: 'Back Squat', estimated1rm: 140, achievedAt: `${day(2)}T12:00:00.000Z` }] });

for (const [state, read, reason] of [
  ['failed', { error: 'offline' }, /Your body weight could not be read, so there is no level\./],
  ['empty', { data: { latestWeightKg: null } }, /No body weight yet\./],
] as const) {
  test(`no table known and the body weight ${state}: the table is still asked, and Level says why it is bare`, async () => {
    squat();
    put(profileSpec, { user: {} });
    reads.set(keyOf(bodyOverviewSpec(today)), read);
    phone.sex = null;
    await mount();
    assert.match(text(), /Which table should compare you\?/);
    assert.match(text(), reason);
  });
}

test('with a weight and no table, the question is the only reason given', async () => {
  squat();
  put(profileSpec, { user: {} });
  put(bodyOverviewSpec(today), { latestWeightKg: 80 });
  phone.sex = null;
  await mount();
  assert.match(text(), /Which table should compare you\?/);
  assert.doesNotMatch(text(), /in the last 12 months, so there is no level/);
});

test('a table answered on the phone can be changed even when the lift has no level', async () => {
  squat();
  put(profileSpec, { user: {} });
  put(bodyOverviewSpec(today), { latestWeightKg: null });
  await mount();
  assert.equal([...doc().querySelectorAll('button')].filter((b) => b.textContent === 'Change table').length, 1);
});

test('with a table from the account there is nothing to change', async () => {
  squat();
  put(profileSpec, { user: { sex: 'male' } });
  put(bodyOverviewSpec(today), { latestWeightKg: null });
  await mount();
  assert.doesNotMatch(text(), /Change table/);
});
