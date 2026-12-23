import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { prWallRows } from '../src/features/trials/data/pr-wall.ts';
import { TRIAL_VIEWS, forgetTrialViews } from '../src/features/trials/data/trial-resources.ts';
import { movementSpec } from '../src/features/health/data/models.ts';
import {
  clearHeldTrialState,
  defaultTrialState,
  heldTrialState,
  holdTrialState,
  trialGate,
  trialMayRead,
  trialView,
  trialsAccountKey,
} from '../src/features/trials/data/trial-state.ts';
import { yearRowsSpec } from '../src/features/trials/data/year-rows.ts';
import { feedSpec } from '../src/features/social/data/models.ts';
import { coreSpecs, foodLogsSpec } from '../src/features/nutrition/data/models.ts';
import { activityHistorySpec, goalsSpec } from '../src/features/health/data/models.ts';
import { nutritionTargetsSpec } from '../src/features/trials/data/streaks-trial.ts';
import { raceRunsSpec } from '../src/features/trials/data/race-trial.ts';
import { sqliteFixture } from './storage-fixture.ts';

const ORIGIN = 'https://example.com';
const trialsDir = join(import.meta.dirname, '../src/features/trials');
const read = (path: string) => readFileSync(join(trialsDir, path), 'utf8');
const screens = readdirSync(join(trialsDir, 'screens')).filter((name) => name.endsWith('TrialScreen.tsx'));

test('a request is allowed only while the trial reads as on', () => {
  assert.equal(trialMayRead('on'), true);
  assert.equal(trialMayRead('off'), false);
  assert.equal(trialMayRead('loading'), false);
});

test('the one trial hook reads through the gate, and every trial screen uses it', () => {
  const hook = read('data/useTrialResource.ts');
  assert.match(hook, /useWorkoutResource\(spec, trialMayRead\(gate\)\)/, 'the gate decides whether it may ask');
  assert.ok(screens.length >= 3, 'the trial screens are found');
  for (const name of screens) {
    const source = read(`screens/${name}`);
    // Meals and timing reads inside its tabs, one tab open at a time: each tab is held to the same rule.
    if (name === 'MealsAndTimingTrialScreen.tsx') {
      for (const tab of ['MealSlotsTab', 'MealDayTab', 'MealTrainingTab']) {
        const text = read(`components/${tab}.tsx`);
        assert.match(text, /useTrialResource\(/, `${tab} reads through useTrialResource`);
        assert.doesNotMatch(text, /useWorkoutResource\b|usePassiveResource|trialMayRead/, `${tab} has no read of its own`);
      }
      continue;
    }
    // Cheers reads inside its tabs, one tab open at a time, as Meals and timing does.
    if (name === 'CheersTrialScreen.tsx') {
      for (const tab of ['CheerTab', 'RecordsTab', 'YourCheersTab']) {
        const text = read(`components/${tab}.tsx`);
        assert.match(text, /useTrialResource\(/, `${tab} reads through useTrialResource`);
        assert.doesNotMatch(text, /useWorkoutResource\b|usePassiveResource|trialMayRead/, `${tab} has no read of its own`);
      }
      continue;
    }
    assert.match(source, /useTrialResource\(/, `${name} reads through useTrialResource`);
    assert.doesNotMatch(source, /useWorkoutResource\b|usePassiveResource|trialMayRead/, `${name} has no read of its own`);
  }
});

test('trial state is held per account, so two accounts never see each other’s', () => {
  clearHeldTrialState();
  const one = trialsAccountKey(ORIGIN, 'one');
  const two = trialsAccountKey(ORIGIN, 'two');
  assert.notEqual(one, two);
  assert.notEqual(trialsAccountKey('https://other.example', 'one'), one);
  const state = defaultTrialState();
  state['eat-next'].on = true;
  holdTrialState(one, state);
  assert.equal(heldTrialState(one)?.['eat-next'].on, true);
  assert.equal(heldTrialState(two), null, 'another account starts with nothing held');
  assert.equal(heldTrialState(null), null);
  const hook = read('data/useTrials.ts');
  assert.match(hook, /read\.key === accountKey/, 'the hook shows a read only for the account it was read for');
  assert.match(hook, /trialsAccountKey\(connection\.origin, connection\.userId\)/);
  clearHeldTrialState();
});

test('a repeat visit paints from what is held: no skeleton, and a held copy shows while the switch is read', () => {
  clearHeldTrialState();
  const key = trialsAccountKey(ORIGIN, 'one');
  assert.equal(heldTrialState(key), null, 'first visit: nothing held, so the first read shows a placeholder');
  holdTrialState(key, defaultTrialState());
  assert.equal(trialGate(heldTrialState(key), 'eat-next'), 'off', 'a repeat visit knows the switch at once');
  const base = { loading: false, empty: false };
  assert.equal(trialView({ ...base, gate: 'loading', hasData: true }), 'ready', 'held data is shown while the gate loads');
  assert.equal(trialView({ ...base, gate: 'loading', hasData: false }), 'loading', 'with nothing held the placeholder stays');
  assert.equal(trialView({ ...base, gate: 'off', hasData: true }), 'off', 'off still shows nothing of the trial');
  assert.equal(trialMayRead('loading'), false, 'and the request stays gated');
  clearHeldTrialState();
});

test('turning a trial off removes its saved copy, whatever day it was taken, and leaves the app’s views alone', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = (await createLocalStorage(db.database)).account(ORIGIN, 'one');
  const rows = { today: null, recent: [], latestWeightKg: null, latestWeightDate: null, activeEnergyKcalToday: null, measuredOverview: [{ date: '2026-12-01', waistCm: 80 }] };
  const connection = {
    origin: ORIGIN,
    userId: 'one',
    timezone: null,
    get: async (path: string) => (path === '/api/muscle-sets' ? { muscles: [{ muscle: 'chest', sets: 3 }] } : path === '/api/friends/feed' ? { users: {}, events: [] } : rows),
    post: async () => ({}),
    put: async () => ({}),
  };
  const resources = new WorkoutResources(storage, connection);
  t.after(() => resources.cancel());
  // The trial's own view, opened on two days, and two views the rest of the app reads too.
  await resources.load(yearRowsSpec('2026-12-10'));
  await resources.load(yearRowsSpec('2026-12-11'));
  await resources.load(movementSpec('2026-11-14', '2026-12-11'));
  await resources.load(feedSpec);
  const saved = async (path: string) => (await storage.keys!('workout-resource.v1:')).filter((key) => key.includes(`"${path}"`));
  assert.ok((await saved('/api/body-metadata')).length >= 1, 'the trial’s view is saved');
  await forgetTrialViews(resources, 'tape-measurements');
  assert.deepEqual(await saved('/api/body-metadata'), [], 'no saved copy of the trial’s view is left, on any day');
  assert.ok((await saved('/api/muscle-sets')).length === 1, 'Training’s own view stays');
  assert.ok((await saved('/api/friends/feed')).length === 1, 'Community’s own view stays');
  // Turning off a trial that owns no view removes nothing.
  await forgetTrialViews(resources, 'eat-next');
  assert.ok((await saved('/api/muscle-sets')).length === 1);
  assert.deepEqual(TRIAL_VIEWS['cheers']().filter((view) => view.path.includes('feed')), []);
  assert.match(read('data/useTrials.ts'), /void forgetTrialViews\(resources, id, stillOn\)/, 'the hub’s switch calls it with the trials still on');
});

test('a view two trials share stays while either is on, and goes with the last of them (#4617 review)', async (t) => {
  const db = await sqliteFixture();
  t.after(() => db.connection.close());
  const storage = (await createLocalStorage(db.database)).account(ORIGIN, 'one');
  const rows = { today: null, recent: [], latestWeightKg: null, latestWeightDate: null, activeEnergyKcalToday: null, measuredOverview: [{ date: '2026-12-01', waistCm: 80 }] };
  const connection = { origin: ORIGIN, userId: 'one', timezone: null, get: async () => rows, post: async () => ({}), put: async () => ({}) };
  const resources = new WorkoutResources(storage, connection);
  t.after(() => resources.cancel());
  await resources.load(yearRowsSpec('2026-12-11'));
  const saved = async () => (await storage.keys!('workout-resource.v1:')).filter((key) => key.includes('"/api/body-metadata"'));
  // Tape and Behaviour insights on; Tape turned off: Behaviour insights still reads the year of rows.
  await forgetTrialViews(resources, 'tape-measurements', ['behaviour-insights', 'tape-measurements']);
  assert.equal((await saved()).length, 1, 'the shared copy stays while another trial reads it');
  await forgetTrialViews(resources, 'behaviour-insights', ['self-experiments']);
  assert.equal((await saved()).length, 1, 'and while the third does');
  // The last one off: nothing still on reads it.
  await forgetTrialViews(resources, 'self-experiments', []);
  assert.deepEqual(await saved(), [], 'it goes with the last trial that reads it');
});

test('every trial screen passes its own gate, and every trial is remounted for a new account (#4617 review)', () => {
  for (const name of screens) {
    if (name === 'MealsAndTimingTrialScreen.tsx' || name === 'CheersTrialScreen.tsx') continue; // read inside their tabs, checked above
    const source = read(`screens/${name}`);
    const calls = [...source.matchAll(/useTrialResource\(([^;]*?)\);/gs)].map((m) => m[1].trim());
    assert.ok(calls.length > 0, `${name} reads through useTrialResource`);
    // A joined screen reads a tab only while it is open (#4612): `only` is the gate, or 'loading' for a hidden tab.
    // Either spelling: `only(tab)`, or a condition that chooses between the gate and 'loading'.
    const tabbed = /const only = \(wanted: Tab\) => \(tab === wanted \? gate : 'loading'\);/.test(source);
    const gated = (c: string) => (tabbed ? c.replace(/only\('\w+'\)$/, 'gate') : c).replace(/,\s*[^,]+\? (?:gate : 'loading'|'loading' : gate)$/, ', gate');
    for (const args of calls.map(gated)) assert.match(args, /,\s*gate\s*(,\s*(\{\s*dropOnLeave: true\s*\}|CREW_FRIEND_LIFTS_OPTIONS)\s*)?$/, `${name} passes its gate, not a fixed value: ${args}`);
    // A failed history read (null) is a failure, never an empty history.
    assert.doesNotMatch(source, /measuredOverview \?\? \[\]/, `${name} does not read a failed history as no days`);
  }
  const app = readFileSync(join(import.meta.dirname, '../src/app/App.tsx'), 'utf8');
  // Every trial screen is drawn by one element in App, keyed on the account.
  const element = app.slice(app.indexOf('<TrialScreenView'), app.indexOf('/>', app.indexOf('<TrialScreenView')) + 2);
  assert.match(element, /key=\{accountKey\}/, 'remounted on an account change');
  assert.match(read('data/useExperiment.ts'), /read\.key === accountKey \? read\.value/, 'an experiment read for one account is never shown for another');
});

test('the PR wall leaves out a level-up or badge that carries an exercise name', () => {
  const rows = prWallRows(
    [
      { type: 'level_up', userId: 'a', displayName: 'Friend A', avatar: null, occurredAt: '2026-12-11T10:00:00Z', payload: { exerciseName: 'Squat', weightKg: 100 } },
      { type: 'achievement', userId: 'a', displayName: 'Friend A', avatar: null, occurredAt: '2026-12-11T09:00:00Z', payload: { exerciseName: 'Bench Press' } },
      { type: 'pr', userId: 'a', displayName: 'Friend A', avatar: null, occurredAt: '2026-12-11T08:00:00Z', payload: { exerciseName: 'Deadlift', weightKg: 150 } },
    ],
    { a: { displayName: 'Friend A', avatar: null } },
    new Date('2026-12-12T00:00:00Z'),
  );
  assert.deepEqual(rows.map((row) => row.exercise), ['Deadlift']);
});

test('the tape trial says how far back it reads', () => {
  const source = read('screens/TapeMeasurementsTrialScreen.tsx');
  assert.match(source, /last 366 days/);
  assert.doesNotMatch(source, /12 months/);
});

test('plates and warm-up, bed and wake times and protein trials read through the gate, and turning protein off forgets the saved reads an earlier version left', async (t) => {
  for (const name of ['PlatesAndWarmUpTrialScreen.tsx', 'BedAndWakeTrialScreen.tsx', 'MealsAndTimingTrialScreen.tsx']) {
    assert.ok(screens.includes(name), `${name} is a trial screen the checks above cover`);
  }
  // The protein figures come from the phone's nutrition store, not seven requests (#4792).
  assert.equal([...read('components/MealSlotsTab.tsx').matchAll(/foodLogsSpec/g)].length, 0);
  assert.deepEqual(TRIAL_VIEWS['plates-and-warm-up'](), []);
  assert.deepEqual(TRIAL_VIEWS['bed-and-wake'](), []);
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = (await createLocalStorage(db.database)).account(ORIGIN, 'one');
  const connection = {
    origin: ORIGIN,
    userId: 'one',
    timezone: null,
    get: async (path: string) => (path === '/api/nutrition/food-logs' ? [] : path === '/api/nutrition/meal-types' ? [] : { muscles: [] }),
    post: async () => ({}),
    put: async () => ({}),
  };
  const resources = new WorkoutResources(storage, connection);
  t.after(() => resources.cancel());
  await resources.load(foodLogsSpec('2026-12-11'));
  await resources.load(foodLogsSpec('2026-12-12'));
  await resources.load(coreSpecs.mealTypes);
  await resources.load(movementSpec('2026-11-14', '2026-12-11'));
  const saved = async (path: string) => (await storage.keys!('workout-resource.v1:')).filter((key) => key.includes(`"${path}"`));
  assert.equal((await saved('/api/nutrition/food-logs')).length, 2);
  await forgetTrialViews(resources, 'meals-and-timing');
  assert.deepEqual(await saved('/api/nutrition/food-logs'), [], 'every day’s saved logs go, whatever the date');
  assert.deepEqual(await saved('/api/nutrition/meal-types'), []);
  assert.equal((await saved('/api/muscle-sets')).length, 1, 'another trial’s own view stays');
});

test('the friends’ reactions trial is covered by the same gates: its screen, its controls and its saved views (#4680)', () => {
  assert.ok(screens.includes('CheersTrialScreen.tsx'), 'its screen is one the checks above cover');
  const paths = TRIAL_VIEWS['cheers']().map((view) => view.path);
  assert.deepEqual(paths, ['/api/friends/reactions', '/api/friends/reactions/unseen'], 'turning it off forgets exactly its own two views');
  // The controls on Friends and the count on its entry read through the trial's gate hook, not a read of their own.
  const hook = read('data/useFriendReactions.ts');
  assert.doesNotMatch(hook, /useWorkoutResource\b|usePassiveResource/, 'no read of its own');
  assert.equal([...hook.matchAll(/useTrialResource\(/g)].length, 2, 'the list and the count, both gated');
  assert.match(hook, /useTrialSurfaceGate\('cheers'\)/, 'the controls follow the same switch and record nothing');
  // The phone's place in the list is a time the server gave and is kept per account, never a server read.
  assert.match(hook, /storage\.account\(connection\.origin, connection\.userId\)/);
});

test('the streaks and race-time trials forget only their own saved views when turned off', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = (await createLocalStorage(db.database)).account(ORIGIN, 'one');
  const answers: Record<string, unknown> = {
    '/api/body-metadata': { today: null, recent: [], latestWeightKg: null, latestWeightDate: null, activeEnergyKcalToday: null, measuredOverview: [{ date: '2026-12-01', steps: 9000 }] },
    '/api/nutrition/targets': { proteinG: 150 },
    '/api/user/goals': { stepsGoal: 8000, stepsGoalType: 'daily' },
    '/api/activity-logs': { activityLogs: [] },
  };
  const connection = { origin: ORIGIN, userId: 'one', timezone: null, get: async (path: string) => answers[path], post: async () => ({}), put: async () => ({}) };
  const resources = new WorkoutResources(storage, connection);
  t.after(() => resources.cancel());
  await resources.load(yearRowsSpec('2026-12-11'));
  await resources.load(nutritionTargetsSpec);
  await resources.load(goalsSpec);
  await resources.load(activityHistorySpec);
  await resources.load(raceRunsSpec);
  const saved = async (path: string) => (await storage.keys!('workout-resource.v1:')).filter((key) => key.includes(`"${path}"`));
  assert.equal((await saved('/api/activity-logs')).length, 2, 'Health’s 30-day copy and the trial’s 90-day copy');
  await forgetTrialViews(resources, 'race-times');
  const left = await saved('/api/activity-logs');
  assert.equal(left.length, 1, 'only the trial’s 90-day copy goes');
  assert.ok(left[0].includes('"30"'), 'Health’s 30-day copy stays');
  // Turned off while another trial still reads the year of rows: the targets go, the rows stay.
  await forgetTrialViews(resources, 'streaks', ['streaks', 'tape-measurements']);
  assert.deepEqual(await saved('/api/nutrition/targets'), [], 'the stored targets are the trial’s own');
  assert.equal((await saved('/api/body-metadata')).length, 1, 'the shared year of rows stays for the trial still on');
  assert.equal((await saved('/api/user/goals')).length, 1, 'the goals are the app’s own and stay');
  await forgetTrialViews(resources, 'streaks', []);
  assert.deepEqual(await saved('/api/body-metadata'), [], 'the rows go with the last trial that reads them');
});

test('the friends’ challenges trial is covered by the same gates: its screen and its saved views (#4694)', () => {
  assert.ok(screens.includes('FriendChallengesTrialScreen.tsx'), 'its screen is one the checks above cover');
  const views = TRIAL_VIEWS['friends-challenges']();
  assert.equal(views.length, 1, 'one path holds the list and every scoreboard');
  assert.equal(views[0].path, '/api/friends/challenges');
  assert.equal(views[0].queryMatches?.({ id: 'any' }), true, 'whichever scoreboard was saved');
  assert.equal(views[0].queryMatches?.({}), true, 'and the list');
});
