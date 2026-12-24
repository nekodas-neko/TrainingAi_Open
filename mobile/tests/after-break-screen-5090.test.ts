// #5090 review: what Home was told reaches the session screen. The REAL SessionScreen, its real
// preparation and the real useBreakChoice over a real HomeStore and real resources. Made-up data.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dom, given, open } from './after-break-screen-rig-5090.ts';

const prescribed = {
  state: {
    phase: 'deload', prescriptionStatus: 'auto_applied',
    prescription: { phase: 'deload', phaseAction: 'deload_recommended', deload: true, exercises: [],
      reasoning: 'Made-up.', estimatedSessionDurationMin: 40 },
  },
};

test('"Lighter session" on Home starts the screen on Deload, and a change of mind is kept', async (t) => {
  const { kept } = await open(t, 'lighter');
  assert.equal(given.label, 'Start deload');
  assert.equal(given.options.aiDeload, true);
  assert.equal(given.disabled, false);
  await dom.click('Train full instead');
  await dom.act(async () => dom.wait(50));
  assert.equal(given.options.aiDeload, false);
  assert.equal(kept(), 'full');
});

test('"Full session" on Home keeps a prescribed deload off', async (t) => {
  const { kept } = await open(t, 'full', { plan: prescribed });
  assert.equal(given.label, 'Start workout');
  assert.equal(given.options.aiDeload, false);
  assert.equal(given.options.fullOverride, false);
  await dom.click('Deload today instead');
  await dom.act(async () => dom.wait(200));
  assert.equal(given.options.aiDeload, true);
  assert.equal(kept(), 'lighter');
});

test('while the deload is loading, neither Start can run the full plan', async (t) => {
  const { click } = await open(t, 'lighter', { slowDeload: true });
  await click('Open the lift');
  assert.equal(given.disabled, true, 'the footer');
  assert.equal(given.sheetDisabled, true, 'the exercise sheet');
});

test('once it is in, both can start', async (t) => {
  const { click } = await open(t, 'lighter');
  await click('Open the lift');
  assert.equal(given.disabled, false);
  assert.equal(given.sheetDisabled, false);
});
