// #5083: More and "Who sees what" read the challenge and trainer lists whatever is switched on. A copy of
// either stays on the phone only while a Trial that keeps it is on, so "Turning this off clears what it saved" holds.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { CHALLENGES_PATH, challengesSpec, scoreboardSpec } from '../src/features/trials/data/friend-challenges.ts';
import { relationshipsSpec } from '../src/features/trials/data/trainer-models.ts';
import { TRIAL_VIEWS, forgetTrialViews } from '../src/features/trials/data/trial-resources.ts';
import { clearHeldTrialState, holdTrialState, readTrialState, trialsAccountKey, updateTrial } from '../src/features/trials/data/trial-state.ts';
import { TRIAL_IDS } from '../src/features/trials/registry.ts';
import { sqliteFixture } from './storage-fixture.ts';

const ORIGIN = 'https://example.com';
const ANSWERS: Record<string, unknown> = {
  [CHALLENGES_PATH]: { challenges: [], asOf: '2026-12-23T00:00:00.000Z' },
  [relationshipsSpec.path]: { asTrainer: [], asTrainee: [] },
};

async function phone(t: test.TestContext) {
  clearHeldTrialState();
  const fixture = await sqliteFixture();
  t.after(() => fixture.connection.close());
  const storage = (await createLocalStorage(fixture.database)).account(ORIGIN, 'one');
  const connection = {
    origin: ORIGIN,
    userId: 'one',
    timezone: 'UTC',
    get: async (path: string) => ANSWERS[path],
  };
  const app = () => new WorkoutResources(storage, connection as never);
  const saved = async () => {
    const keys = await storage.keys!('workout-resource.v1:');
    return [CHALLENGES_PATH, relationshipsSpec.path].filter((path) => keys.some((key: string) => key.includes(path)));
  };
  const flip = async (id: 'challenges' | 'people-training', on: boolean) => {
    const state = await updateTrial(storage, id, { on });
    holdTrialState(trialsAccountKey(ORIGIN, 'one'), state);
  };
  return { storage, app, saved, flip };
}

const readBoth = async (resources: WorkoutResources) => {
  await resources.load(challengesSpec, true);
  await resources.load(relationshipsSpec, true);
  resources.flushWrites();
};

test('with the Trials off, reading for a badge saves neither list, before or after a restart', async (t) => {
  const { app, saved } = await phone(t);
  const first = app();
  await readBoth(first);
  assert.ok(first.state(challengesSpec).data, 'the badge still has its list');
  assert.deepEqual(await saved(), []);
  clearHeldTrialState();
  await readBoth(app());
  assert.deepEqual(await saved(), []);
});

test('a Trial that is on keeps its list, and switching it off clears it for good', async (t) => {
  const { app, saved, flip, storage } = await phone(t);
  await flip('challenges', true);
  await flip('people-training', true);
  const resources = app();
  await readBoth(resources);
  assert.deepEqual(await saved(), [CHALLENGES_PATH, relationshipsSpec.path]);
  for (const id of ['challenges', 'people-training'] as const) {
    await flip(id, false);
    await forgetTrialViews(resources, id);
  }
  await readBoth(resources);
  assert.deepEqual(await saved(), []);
  // A restart holds no switches: they are read from the phone.
  clearHeldTrialState();
  assert.equal((await readTrialState(storage)).challenges.on, false);
  await readBoth(app());
  assert.deepEqual(await saved(), []);
});

test('a copy an earlier build left behind goes at the next read', async (t) => {
  const { app, saved, flip } = await phone(t);
  await flip('challenges', true);
  await flip('people-training', true);
  await readBoth(app());
  await flip('challenges', false);
  await flip('people-training', false);
  await readBoth(app());
  assert.deepEqual(await saved(), []);
});

test('each list is kept by exactly the Trials whose switch-off forgets it', async (t) => {
  const { storage } = await phone(t);
  for (const spec of [challengesSpec, scoreboardSpec('x'), relationshipsSpec]) {
    for (const id of TRIAL_IDS) {
      for (const other of TRIAL_IDS) if (other !== id) await updateTrial(storage, other, { on: false });
      await updateTrial(storage, id, { on: true });
      const forgets = TRIAL_VIEWS[id]().some((view) => view.path === spec.path);
      assert.equal(await spec.keep({ storage, origin: ORIGIN, userId: 'one' }), forgets, `${id} and ${spec.path}`);
    }
  }
});
