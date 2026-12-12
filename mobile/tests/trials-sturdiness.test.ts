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
  state['movement-balance'].on = true;
  holdTrialState(one, state);
  assert.equal(heldTrialState(one)?.['movement-balance'].on, true);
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
  assert.equal(trialGate(heldTrialState(key), 'movement-balance'), 'off', 'a repeat visit knows the switch at once');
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
  await forgetTrialViews(resources, 'movement-balance');
  assert.ok((await saved('/api/muscle-sets')).length === 1);
  assert.deepEqual(TRIAL_VIEWS['friends-pr-wall'](), []);
  assert.match(read('data/useTrials.ts'), /patch\.on === false\) void forgetTrialViews\(/, 'the hub’s switch calls it');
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
