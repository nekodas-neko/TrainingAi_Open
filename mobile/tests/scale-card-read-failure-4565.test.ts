import assert from 'node:assert/strict';
import { test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4565 item 3, rendered: the scale card says a read failed, offers a retry, and times pending rows.
const cardFile = here('../../src/features/devices/components/ScaleCard.tsx');
const stubs = here('./scale-card-stubs-4565.ts');
const dom = await loadDom([
  {
    from: cardFile,
    to: stubs,
    specifiers: [
      '../../../shared/ui',
      '../../workouts/WorkoutProvider',
      '../../workouts/data/WorkoutDataProvider',
      '../../../core/reporting',
      '../scale/ScaleProvider',
    ],
  },
]);
const { ScaleCard } = await import(cardFile);
const { fake } = await import('./fixtures/scale-card-stubs-4565.ts');
const mount = () => dom.act(async () => dom.root.render(dom.h(ScaleCard, {})));
const html = () => document.getElementById('root')!.textContent ?? '';

test('a failed read of the waiting weigh-ins is stated, and Retry reads both again', async () => {
  fake.waiting.error = 'Could not load (no connection)';
  await mount();
  assert.match(html(), /Weigh-ins unavailable \/ Could not load \(no connection\)/);
  await dom.click('Retry');
  assert.equal(fake.waiting.refreshes, 1);
  assert.equal(fake.today.refreshes, 1);
  fake.waiting.error = null;
});

test('a failed read of today is stated too', async () => {
  fake.today.error = 'Could not load today';
  await mount();
  assert.match(html(), /Could not load today/);
  fake.today.error = null;
});

test('no failure, no status', async () => {
  await mount();
  assert.doesNotMatch(html(), /unavailable/);
});

test('a pending weigh-in shows its time in the user’s time zone', async () => {
  // 02:30 UTC is 12:30 pm in Brisbane.
  fake.waiting.data = { pending: [{ id: 1, measuredAt: '2026-01-15T02:30:00.000Z', weightKg: 80.2 }], dismissed: [] };
  await mount();
  assert.match(html(), /80\.2 kg\s+12:30\s?pm/i);
});

// #4565 item 6: Forget asks first; only the confirm forgets.
test('Forget opens a confirm, Keep paired closes it, and only Forget in the confirm forgets', async () => {
  fake.waiting.data = null;
  fake.scale.forgets = 0;
  await mount();
  await dom.click('Forget');
  assert.equal(fake.scale.forgets, 0);
  assert.match(html(), /Forget this scale\?You will need to pair it again\./);
  await dom.click('Keep paired');
  assert.equal(fake.scale.forgets, 0);
  assert.doesNotMatch(html(), /Forget this scale/);
  await dom.click('Forget');
  const buttons = [...document.querySelectorAll('[role=dialog] button')] as HTMLButtonElement[];
  await dom.act(async () => buttons.find((b) => b.textContent === 'Forget')!.click());
  assert.equal(fake.scale.forgets, 1);
  assert.doesNotMatch(html(), /Forget this scale/);
});
