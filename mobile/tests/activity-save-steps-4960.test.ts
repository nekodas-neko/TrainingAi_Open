import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ActivityStore } from '../src/features/activities/data/ActivityStore.ts';
import { treadmillSteps } from '../src/features/activities/data/guidance.ts';
import type { AccountConnection } from '../src/features/account/session.ts';
import { dom, openEditor, sim, type } from './fixtures/activity-save-harness.ts';

// #4960: a fast treadmill run with a typed distance could not be saved, because the step estimate
// worked out from that distance failed the steps-per-minute rule. All figures here are made up.
const id = '10000000-0000-4000-8000-000000004960';
async function treadmillStore(minutes: number, distance: string) {
  const values = new Map<string, string>();
  let now = Date.parse('2026-03-02T12:00:00+10:00');
  const store = new ActivityStore(
    {
      get: async (key: string) => values.get(key) ?? null,
      set: async (key: string, value: string) => void values.set(key, value),
      remove: async (key: string) => void values.delete(key),
    },
    {
      origin: 'https://example.com',
      userId: 'one',
      timezone: 'Australia/Brisbane',
      get: async () => ({}),
      post: async () => {
        throw new Error('Offline');
      },
    } as unknown as AccountConnection,
    () => id,
    () => {},
    () => now,
  );
  await store.initialize();
  await store.start({ id: 'treadmill', label: 'Treadmill', icon: 'PersonSimpleWalk', isDistanceBased: false });
  await store.begin();
  now += minutes * 60_000;
  await store.finish();
  await store.update({ distance });
  return store;
}

for (const [distance, heightCm] of [['3', 160], ['3.5', 175]] as const) {
  test(`a treadmill run of ${distance} km in 20 min at ${heightCm} cm saves, without the estimate`, async () => {
    const store = await treadmillStore(20, distance);
    await store.save('Australia/Brisbane', { steps: treadmillSteps(Number(distance), heightCm) });
    const payload = store.getSnapshot().rows[0].payload;
    assert.equal(payload.distanceKm, Number(distance));
    assert.equal(payload.steps, undefined);
  });
}

test('an estimate inside the steps rule is still saved', async () => {
  const store = await treadmillStore(20, '2');
  const steps = treadmillSteps(2, 175);
  await store.save('Australia/Brisbane', { steps });
  assert.equal(store.getSnapshot().rows[0].payload.steps, steps);
});

const log = {
  id,
  date: '2026-03-02',
  activityType: 'treadmill',
  title: 'Treadmill',
  durationMin: 20,
  distanceKm: 2,
};
const save = () => dom.click('Save changes');

test('the editor saves the same fast run, without the estimate', async () => {
  sim.heightCm = 160;
  await openEditor(log);
  await type('Distance (km)', '3');
  await save();
  assert.equal(sim.saved.length, 1);
  assert.equal(sim.saved[0].distanceKm, 3);
  assert.equal(sim.saved[0].steps, undefined);
  assert.equal(sim.closed, 1);
});

test('recorded steps that do not fit the time are still refused', async () => {
  await openEditor({ ...log, steps: 9000, cadenceSource: 'strap' });
  await type('Distance (km)', '2.5');
  await save();
  assert.equal(sim.saved.length, 0);
  assert.equal(sim.closed, 0);
});
