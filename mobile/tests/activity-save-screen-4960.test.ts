import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ActivityLogBody } from '@trainingai/shared/validation/activity-log';
import { ActivityStore } from '../src/features/activities/data/ActivityStore.ts';
import type { AccountConnection } from '../src/features/account/session.ts';
import { dom, errorUnder, headerText, input, openScreen, screen, type } from './fixtures/activity-save-harness.ts';


// #4960 on the "Activity complete" screen: the real screen, field and store. Figures are made up.
const TREADMILL = 'Treadmill says a different distance?';
const COVERED = 'Distance covered (km)';
const tooFar = 'That distance does not fit the recorded time of 20 min. The longest distance that fits is 40.0 km.';

async function finished(typeId: string) {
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
    () => '10000000-0000-4000-8000-000000004962',
    () => {},
    () => now,
  );
  await store.initialize();
  await store.start({ id: typeId, label: typeId, icon: 'PersonSimpleWalk', isDistanceBased: typeId !== 'treadmill' });
  await store.begin();
  now += 20 * 60_000;
  await store.finish();
  screen.store = store;
  screen.route = [];
  await openScreen();
  return store;
}
const save = () => dom.click('Save');

for (const [typeId, label] of [['treadmill', TREADMILL], ['run', COVERED], ['walk', COVERED], ['cycle', COVERED]] as const) {
  test(`${typeId}: a refused distance is explained under its box, which keeps what was typed`, async () => {
    const store = await finished(typeId);
    await type(label, '900');
    await save();
    assert.equal(errorUnder(label), tooFar);
    assert.equal(input(label).value, '900');
    assert.equal(headerText(), '');
    assert.equal(store.getSnapshot().rows.length, 0);
    await type(label, '3');
    assert.equal(errorUnder(label), '', 'editing clears it');
    await save();
    assert.equal(store.getSnapshot().rows[0].payload.distanceKm, 3);
  });
}

test('the reported fast treadmill run saves from the screen', async () => {
  screen.heightCm = 160;
  const store = await finished('treadmill');
  await type(TREADMILL, '3');
  await save();
  assert.equal(store.getSnapshot().rows[0]?.payload.distanceKm, 3);
});

test('a recorded route has no box, so the refusal is in the header and offers nothing to type', async () => {
  const store = await finished('run');
  screen.route = [
    { lat: -27.47, lng: 153.02, t: Date.parse('2026-03-02T12:01:00+10:00') },
    { lat: -27.48, lng: 153.02, t: Date.parse('2026-03-02T12:06:00+10:00') },
  ];
  // The recording's own filter cannot produce an impossible route, so the save is made to refuse one.
  store.save = async () => {
    ActivityLogBody.parse({ date: '2026-03-02', activityType: 'run', title: 'Run', durationMin: 20, distanceKm: 900 });
  };
  await openScreen();
  assert.equal(input(COVERED), null);
  await save();
  assert.equal(headerText(), 'The recorded distance looks wrong for this time.');
});

// #4970: the done screen leads with the steps the save will carry, so an estimate the save leaves
// out is not shown either.
test('treadmill: a step estimate the save leaves out is not shown', async () => {
  screen.heightCm = 175;
  await finished('treadmill');
  await type(TREADMILL, '3');
  assert.equal(screen.stepsShown?.source, 'est. from distance', 'an estimate inside the steps rule is shown');
  await type(TREADMILL, '3.5');
  assert.notEqual(screen.stepsShown?.source, 'est. from distance');
});
