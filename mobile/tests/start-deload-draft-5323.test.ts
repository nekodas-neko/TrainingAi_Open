// #5323: after a tap on "Deload today instead" (or "Train full instead") nothing can be started until
// the list asked for is the one the server answered with, never the phone's earlier copy of it.
// The REAL session screen, preparation and resources over a real store. Made-up data.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dom, given, open } from './after-break-screen-rig-5090.ts';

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
