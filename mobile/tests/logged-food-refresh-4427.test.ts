// #4427: one logged food re-reads only what is on screen, and only once.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { date, mealType, rice, energy, search, library, setup } from './nutrition-fixture-4427.ts';

// One session shape: today's energy on screen, `past` older days and `terms` search terms opened
// earlier and left. Returns the reads a single logged food caused.
async function loggedFoodReads(past: number, terms: number) {
  const t = setup();
  await t.open();
  const days = Array.from({ length: past }, (_, n) => `2026-10-${String(10 - n).padStart(2, '0')}`);
  const specs = [
    energy(date),
    ...days.map(energy),
    ...Array.from({ length: terms }, (_, n) => search(`term${n}`)),
    ...Array.from({ length: terms }, (_, n) => library(`term${n}`)),
  ];
  for (const spec of specs) {
    await t.resources.load(spec);
  }
  // Only today's energy has a reader on screen.
  const release = t.resources.watch(energy(date));
  t.reads.clear();
  await t.store.logFoods([{ ...rice, quantityMultiplier: 1 }], date, mealType.id);
  await t.store.sync();
  await t.settle();
  const result = {
    today: t.count('/api/nutrition/energy-balance', { date }),
    past: days.reduce(
      (sum, day) => sum + t.count('/api/nutrition/energy-balance', { date: day }),
      0,
    ),
    search: Array.from({ length: terms }, (_, n) =>
      t.count('/api/nutrition/food-search', { q: `term${n}`, region: 'AU' }),
    ).reduce((a, b) => a + b, 0),
    library: Array.from({ length: terms }, (_, n) =>
      t.count('/api/nutrition/food-items', { q: `term${n}` }),
    ).reduce((a, b) => a + b, 0),
    total: t.total(),
  };
  release();
  t.store.cancel();
  t.resources.cancel();
  return result;
}

test('one logged food reads today at most twice and leaves old days and old searches alone', async () => {
  const r = await loggedFoodReads(1, 1);
  assert.equal(r.past, 0);
  assert.equal(r.search, 0);
  assert.equal(r.library, 0);
  // Once when the server confirms the food, and once more for whatever else that flush confirmed
  // (today, the meal's status), folded into one.
  assert.ok(r.today >= 1 && r.today <= 2, `today was read ${r.today} times`);
});

test('reads per logged food do not grow with the views held', async () => {
  const small = await loggedFoodReads(1, 1);
  const large = await loggedFoodReads(9, 6);
  assert.equal(large.total, small.total);
  assert.equal(large.past + large.search + large.library, 0);
});

test('nothing is re-read before the server holds the food', async () => {
  const t = setup();
  await t.open();
  await t.resources.load(energy(date));
  const release = t.resources.watch(energy(date));
  t.reads.clear();
  // Held at the push: the food is queued and shown from the overlay, the server has nothing yet.
  let release2 = () => {};
  t.holdPush(new Promise<void>((resolve) => (release2 = resolve)));
  await t.store.logFoods([{ ...rice, quantityMultiplier: 1 }], date, mealType.id);
  for (let tick = 0; tick < 5; tick++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.equal(t.timers.run, null);
  assert.equal(t.count('/api/nutrition/energy-balance', { date }), 0);
  release2();
  await t.store.sync();
  assert.ok(t.timers.run, 'the confirmed food is announced');
  release();
});

test('an entry expired while unmounted loads when it is next mounted', async () => {
  const t = setup();
  await t.open();
  const past = energy('2026-10-05');
  await t.resources.load(past);
  t.resources.invalidate(['/api/nutrition']);
  t.reads.clear();
  await t.resources.refreshVisible();
  assert.equal(t.count('/api/nutrition/energy-balance', { date: '2026-10-05' }), 0);
  // The reader mounts: the hook registers it and loads it, and the expired copy is read again.
  const release = t.resources.watch(past);
  await t.resources.load(past);
  assert.equal(t.count('/api/nutrition/energy-balance', { date: '2026-10-05' }), 1);
  // Once it unmounts it is left alone again.
  release();
  t.resources.invalidate(['/api/nutrition']);
  await t.resources.refreshVisible();
  assert.equal(t.count('/api/nutrition/energy-balance', { date: '2026-10-05' }), 1);
});

test('a manual refresh still reads every mounted view, not unmounted ones', async () => {
  const t = setup();
  await t.open();
  const mounted = energy(date);
  const gone = energy('2026-10-04');
  await t.resources.load(mounted);
  await t.resources.load(gone);
  const release = t.resources.watch(mounted);
  t.reads.clear();
  await t.resources.refreshVisible(true);
  assert.equal(t.count('/api/nutrition/energy-balance', { date }), 1);
  assert.equal(t.count('/api/nutrition/energy-balance', { date: '2026-10-04' }), 0);
  release();
});

test('a view with two readers stays watched until both are gone', async () => {
  const t = setup();
  const spec = energy(date);
  await t.resources.load(spec);
  const a = t.resources.watch(spec);
  const b = t.resources.watch(spec);
  a();
  a();
  t.reads.clear();
  await t.resources.refreshVisible(true);
  assert.equal(t.count('/api/nutrition/energy-balance', { date }), 1);
  b();
  await t.resources.refreshVisible(true);
  assert.equal(t.count('/api/nutrition/energy-balance', { date }), 1);
});

test('a new saved food still refreshes a mounted food list, and a logged food does not', async () => {
  const t = setup();
  await t.open();
  const list = library('ri');
  await t.resources.load(list);
  const release = t.resources.watch(list);
  t.reads.clear();
  await t.store.logFoods([{ ...rice, quantityMultiplier: 1 }], date, mealType.id);
  await t.store.sync();
  await t.settle();
  assert.equal(t.count('/api/nutrition/food-items', { q: 'ri' }), 0);
  const created = { ...rice, id: undefined, name: 'Rice, brown', quantityMultiplier: 1 };
  await t.store.logFoods([created], date, mealType.id);
  await t.store.sync();
  await t.settle();
  assert.equal(t.count('/api/nutrition/food-items', { q: 'ri' }), 1);
  release();
});

test('the first change is passed on at once, later ones fold, and a folded one runs when the app goes to the background', async () => {
  const t = setup();
  await t.open();
  const spec = energy(date);
  await t.resources.load(spec);
  const release = t.resources.watch(spec);
  const todayReads = () => t.count('/api/nutrition/energy-balance', { date });
  t.reads.clear();
  t.relay.notify();
  await t.resources.refreshVisible();
  assert.equal(todayReads(), 1, 'the first change does not wait for the window');
  t.relay.notify();
  t.relay.notify();
  await t.resources.refreshVisible();
  assert.equal(todayReads(), 1, 'changes inside the window wait for it to close');
  t.relay.flush();
  await t.resources.refreshVisible();
  assert.equal(todayReads(), 2, 'leaving the app runs the folded change now');
  assert.equal(t.timers.run, null);
  t.relay.flush();
  await t.resources.refreshVisible();
  assert.equal(todayReads(), 2, 'with nothing folded, a second flush does nothing');
  release();
});

test('a steady stream of changes is passed on once per window, never held back until it stops', async () => {
  const t = setup();
  await t.open();
  const spec = energy(date);
  await t.resources.load(spec);
  const release = t.resources.watch(spec);
  const todayReads = () => t.count('/api/nutrition/energy-balance', { date });
  const closeWindow = async () => {
    const close = t.timers.run;
    t.timers.run = null;
    close?.();
    await t.resources.refreshVisible();
  };
  t.reads.clear();
  // A queue draining after a reconnect: three confirmations inside every window, ten windows long.
  for (let window = 0; window < 10; window++) {
    t.relay.notify();
    t.relay.notify();
    t.relay.notify();
    await t.resources.refreshVisible();
    assert.equal(todayReads(), window + 1, `window ${window}: one read so far per window`);
    await closeWindow();
  }
  // The stream stops: the last window's folded changes were announced when it closed, and the
  // window that opened behind them closes with nothing to say.
  assert.equal(todayReads(), 11);
  await closeWindow();
  assert.equal(todayReads(), 11);
  assert.equal(t.timers.run, null);
  release();
});
