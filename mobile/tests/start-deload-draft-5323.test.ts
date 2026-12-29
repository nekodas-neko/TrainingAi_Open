// #5323: after a tap on "Deload today instead" (or "Train full instead") nothing can be started until
// the list asked for is the one the server answered with, never the phone's earlier copy of it.
// The REAL session screen, preparation and resources over a real store. Made-up data.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { dom, given, open } from './after-break-screen-rig-5090.ts';
import { sqliteFixture } from './storage-fixture.ts';

const { WorkoutResources } = await import('../src/features/workouts/data/WorkoutResources.ts');
const { injurySpec } = await import('../src/features/workouts/data/models.ts');
const { LIST_WAIT_MS } = await import('../src/features/workouts/data/useSessionPreparation.ts');

test('a saved copy of the lighter list does not make Start ready before the server answers', async (t) => {
  const { click, answer } = await open(t, undefined, { saved: ['deload'], held: 'deload' });
  await click('Open the lift');
  await click('Deload today instead');
  assert.equal(given.disabled, true, 'the footer');
  assert.equal(given.sheetDisabled, true, 'the exercise sheet');
  assert.equal(given.label, 'Start workout', 'the draft is not shown');
  assert.equal(given.options.aiDeload, false);
  await answer();
  assert.equal(given.disabled, false);
  assert.equal(given.sheetDisabled, false);
  assert.equal(given.label, 'Start deload');
  assert.equal(given.options.aiDeload, true);
});

test('when the lighter read fails, the saved copy is used and Start is not left grey', async (t) => {
  const { click, answer } = await open(t, undefined, { saved: ['deload'], held: 'deload' });
  await click('Deload today instead');
  await answer(false);
  assert.equal(given.disabled, false);
  assert.equal(given.label, 'Start deload');
});

test('"Train full instead" waits while the full list is still the saved copy', async (t) => {
  const { click, answer } = await open(t, 'lighter', { saved: ['full'], held: 'full' });
  assert.equal(given.label, 'Start deload');
  assert.equal(given.disabled, false, 'the lighter list is in');
  await click('Open the lift');
  await dom.click('Train full instead');
  await dom.act(async () => dom.wait(50));
  assert.equal(given.disabled, true, 'the footer');
  assert.equal(given.sheetDisabled, true, 'the exercise sheet');
  await answer();
  assert.equal(given.disabled, false);
  assert.equal(given.sheetDisabled, false);
  assert.equal(given.label, 'Start workout');
});

test('"Resume workout" starts no list, so a list still loading never greys it', async (t) => {
  // Under way there is no Deload link: the lighter list is still loading because Home chose it.
  const { click } = await open(t, 'lighter', { saved: ['deload'], held: 'deload', underWay: true });
  await click('Open the lift');
  assert.equal(given.disabled, false, 'the footer');
  assert.equal(given.sheetDisabled, false, 'the exercise sheet');
});

// Real time: the limit is a timer, and a timer is never mocked here.
const past = () => dom.act(async () => dom.wait(LIST_WAIT_MS + 300));

test('after the limit the phone’s lighter copy counts as the list, chosen here or on Home', async (t) => {
  for (const choice of [undefined, 'lighter'] as const) {
    const { click } = await open(t, choice, { saved: ['deload'], held: 'deload' });
    if (!choice) await click('Deload today instead');
    assert.equal(given.disabled, true, 'waiting');
    await past();
    assert.equal(given.disabled, false);
    assert.equal(given.label, 'Start deload');
  }
});

test('after the limit "Train full instead" goes by the saved full list', async (t) => {
  const { click } = await open(t, 'lighter', { saved: ['full'], held: 'full' });
  await click('Open the lift');
  await dom.click('Train full instead');
  await past();
  assert.equal(given.disabled, false);
  assert.equal(given.label, 'Start workout');
});

test('with no saved copy the limit changes nothing', async (t) => {
  const { click } = await open(t, undefined, { held: 'deload' });
  await click('Deload today instead');
  await past();
  assert.equal(given.disabled, true);
});

test('a read just answered is current; one still out is not', async () => {
  let release = () => {};
  const waiting = new Promise<void>((resolve) => (release = resolve));
  const db = sqliteFixture();
  const storage = (await createLocalStorage(db.database)).account('https://example.com', 'u1');
  const resources = new WorkoutResources(storage, {
    origin: 'https://example.com', userId: 'u1', get: async () => { await waiting; return []; },
  } as never);
  assert.equal(resources.isCurrent(injurySpec), false, 'never read');
  const read = resources.load(injurySpec);
  assert.equal(resources.isCurrent(injurySpec), false, 'still out');
  release();
  await read;
  assert.equal(resources.isCurrent(injurySpec), true);
  db.connection.close();
});
