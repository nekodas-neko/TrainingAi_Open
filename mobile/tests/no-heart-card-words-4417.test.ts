// Training load comes from logged workouts, so the card for someone with no heart-rate source does
// not say a device fills it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadIsEmpty } from '../src/features/health/data/body-view.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';

const card = here('../../src/features/health/components/NoHeartSourceCard.tsx');
const dom = await loadDom([
  {
    from: card,
    to: here('./no-heart-card-stubs-4417.ts'),
    specifiers: ['../../../integrations/device-health/platform', '../../../shared/ui',
      '../../workouts/data/WorkoutDataProvider', '../data/models'],
  },
]);
const { NoHeartSourceCard } = await import(card);
const { world } = await import('./fixtures/no-heart-card-stubs-4417.ts');
async function text(load: unknown) {
  world.load = load;
  await dom.act(async () => dom.root.render(dom.h(NoHeartSourceCard, { key: Math.random(), onDevices() {} })));
  return document.getElementById('root')!.textContent!;
}
const later = 'Training load fills in as you log workouts.';

test('the title names what a device fills, and nothing else', async () => {
  const shown = await text({ interpretation: 'optimal', acwr: 1.1 });
  assert.match(shown, /^Heart rate and time in zonesThese fill in once a ring or chest strap is connected/);
  assert.ok(!shown.includes(later));
});

test('with the training-load card hidden, the card says where it comes from', async () => {
  assert.ok((await text({ interpretation: 'insufficient_data', acwr: null })).includes(later));
  assert.ok(!(await text(null)).includes(later), 'not while the answer is not in');
});

test('an answer with monotony or strain is not empty', () => {
  const none = { interpretation: 'insufficient_data', acwr: null };
  assert.equal(loadIsEmpty(none), true);
  assert.equal(loadIsEmpty({ ...none, monotony: 1.2 }), false);
  assert.equal(loadIsEmpty({ ...none, strain: 400 }), false);
});
