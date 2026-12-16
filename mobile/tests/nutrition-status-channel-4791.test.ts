// #4791 item 1.3: `syncing` and `loading` are a status channel. A reader of the whole nutrition
// state that shows no status is not rendered by a publish that changes only those; the readers that
// do show status (the records icon, the goals sheet's spinner) still see every flip.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { date, mealType, rice, setup } from './nutrition-fixture-4427.ts';

const base = '../../src/features/nutrition/';
const stubs = here('./nutrition-screen-stubs-4791.ts');
const file = (path: string) => here(base + path);
const dom = await loadDom([
  {
    from: file('data/NutritionProvider.tsx'), to: stubs,
    specifiers: [
      'expo-crypto', '../../../core/storage/StorageProvider', '../../account/AccountProvider',
      '../../workouts/data/useWorkoutDraft', '../../home/data/HomeProvider',
      '../../workouts/data/WorkoutDataProvider', '../../../core/sync/resume',
    ],
  },
  { from: file('data/reconnect.ts'), to: stubs, specifiers: ['../../../core/sync/resume'] },
]);
const provider = await import(file('data/NutritionProvider.tsx'));
const { NutritionStoreProvider, useNutrition, useNutritionBusy } = provider;

const counts = { whole: 0, busy: 0 };
const seenBusy: boolean[] = [];
function WholeReader() {
  useNutrition();
  counts.whole++;
  return null;
}
function BusyReader() {
  const busy = useNutritionBusy();
  counts.busy++;
  seenBusy.push(busy);
  return null;
}

// Window 0: readers are woken at every publish, so this counts the channel alone, not the coalescing.
const t = setup(undefined, 0);
test('one logged food: a whole-state reader skips the status publishes, the status reader sees them', async () => {
  await t.open();
  await dom.act(async () =>
    dom.root.render(
      dom.h(NutritionStoreProvider, { store: t.store, today: date, timezone: 'Australia/Brisbane' },
        dom.h(WholeReader), dom.h(BusyReader)),
    ),
  );
  await dom.act(async () => dom.wait(50));
  const before = { ...counts };
  seenBusy.length = 0;
  let publishes = 0;
  let statusOnly = 0;
  let last = t.store.getSnapshot();
  t.store.subscribe(() => {
    publishes++;
    const now = t.store.getSnapshot();
    const changed = (Object.keys(now) as (keyof typeof now)[]).filter((k) => !Object.is(now[k], last[k]));
    if (changed.every((k) => k === 'syncing' || k === 'loading')) statusOnly++;
    last = now;
  });
  await dom.act(async () => {
    await t.store.logFoods([{ ...rice, quantityMultiplier: 1 }], date, mealType.id);
    await t.store.sync();
    await t.settle();
    await dom.wait(150);
  });
  const whole = counts.whole - before.whole;
  console.log(`status channel: ${publishes} publishes, ${statusOnly} status-only; whole-state reader ${whole} renders; busy reader ${counts.busy - before.busy}`);
  // Pinned exactly so a regression shows. On main every one of the 13 publishes renders the reader.
  assert.equal(publishes, 13);
  assert.equal(statusOnly, 6);
  assert.equal(whole, 7);
  assert.equal(whole, publishes - statusOnly, 'the whole-state reader renders for data publishes only');
  assert.ok(statusOnly > 0, 'the fixture has status publishes');
  assert.ok(seenBusy.includes(true) && seenBusy.at(-1) === false, 'the status reader saw busy come and go');
});

after(async () => {
  await dom.act(async () => dom.root.render(null));
  t.store.cancel();
});
