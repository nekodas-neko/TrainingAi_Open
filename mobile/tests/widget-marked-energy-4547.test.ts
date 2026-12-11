// #4547 group 5. The Android home-screen widget writes whatever it is given, so a marked energy answer
// (the server lost a read, so its budget and macro targets read lower) must not replace the last good
// figure it was given. Made-up numbers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HELD_COPY_MS } from '../src/features/workouts/data/WorkoutResources.ts';
import { energySpec } from '../src/features/health/data/models.ts';
import { energyForWidget, heldExpiresIn, widgetEnergyModels, type HeldEnergy } from '../src/features/widgets/energy-hold.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { budgetEnergyModel, nutritionEnergyModel } from '../src/features/nutrition/data/energy-model.ts';
import { snapshotIdentity, widgetSnapshot } from '../src/features/widgets/snapshot.ts';
import { homeRecommendationModel } from '../src/features/home/data/recommendation-model.ts';

const today = '2026-12-10';
const noon = Date.parse('2026-12-10T02:00:00Z');
const answer = (budgetKcal: number, degraded?: string[], date = today) =>
  energySpec(today).schema.parse({
    date,
    balance: { intakeKcal: 0, expenditureKcal: 0, remainingKcal: 0, activeKcal: 0, restingBaseKcal: 0, restingRateKcal: 0, netKcal: 0, budgetKcal },
    ...(degraded ? { degraded } : {}),
  });
type Energy = ReturnType<typeof answer>;
const totals = { calories: 1260, proteinG: 98, carbsG: 132, fatG: 46 };
const written = (use: Energy | null) =>
  snapshotIdentity(
    widgetSnapshot({
      user: 'user-one', date: today, now: new Date(noon), timezone: 'Australia/Brisbane',
      scores: null, battery: null,
      recommendation: homeRecommendationModel({ catalog: null, catalogLoading: true, trained: [], active: undefined, restChoice: undefined, mood: undefined, moodFailed: false, today }),
      energy: nutritionEnergyModel({ totals, recordedIntake: null, budgetKcal: use?.balance?.budgetKcal, targets: {}, scaledTargets: null }),
      budget: budgetEnergyModel({ totals, recordedIntake: null, budgetKcal: use?.balance?.budgetKcal }),
      water: { ml: 0, goalMl: 2500 },
    }),
  );

test('#4547 widget: a marked energy answer does not change what the widget was last given', () => {
  const good = answer(2500);
  const first = energyForWidget<Energy>(null, good, noon, today, noon);
  assert.equal(first.use, good);
  const marked = answer(1900, ['steps']);
  const second = energyForWidget(first.held, marked, null, today, noon + 5 * 60_000);
  assert.equal(second.use, good, 'the good answer is still the one written');
  assert.equal(written(second.use), written(first.use), 'the snapshot the widget gets is the same');
  assert.notEqual(written(marked), written(good), 'the lower figure would have changed it');
});

test('#4547 widget: with no good answer held, or past half an hour, a marked one is not used', () => {
  const marked = answer(1900, ['steps']);
  assert.equal(energyForWidget<Energy>(null, marked, null, today, noon).use, null);
  const held: HeldEnergy<Energy> = { good: answer(2500), date: today, at: noon };
  assert.equal(energyForWidget(held, marked, null, today, noon + HELD_COPY_MS + 1).use, null);
  assert.equal(energyForWidget(held, marked, null, today, noon - 1).use, null, 'a clock set back is not held');
});

test('#4547 widget: never crosses the day, and a healthy answer replaces a held one', () => {
  const held: HeldEnergy<Energy> = { good: answer(2500), date: '2026-12-09', at: noon - 60_000 };
  const marked = answer(1900, ['steps']);
  assert.equal(energyForWidget(held, marked, null, today, noon).use, null);
  assert.equal(energyForWidget(held, answer(2500, undefined, '2026-12-09'), noon, today, noon).use, null);
  const healthy = answer(2600);
  const current: HeldEnergy<Energy> = { good: answer(2500), date: today, at: noon };
  const next = energyForWidget(current, healthy, noon + 60_000, today, noon + 60_000);
  assert.equal(next.use, healthy);
  assert.equal(next.held?.good, healthy);
});

test('#4547 widget: an unmarked answer is written exactly as before', () => {
  const healthy = answer(2500);
  assert.equal(energyForWidget<Energy>(null, healthy, noon, today, noon).use, healthy);
  assert.equal(energyForWidget<Energy>(null, null, null, today, noon).use, null);
});

test('#4547 widget: the hold is aged from the answer\'s own time, so a six-hour-old saved answer is never held', () => {
  const sixHours = 6 * 60 * 60_000;
  // Cold start: the saved six-hour-old good answer is read first (the widget is given it, as on main) ...
  const first = energyForWidget<Energy>(null, answer(2500), noon - sixHours, today, noon);
  assert.equal(first.held?.at, noon - sixHours);
  // ... then the fresh answer is marked: nothing older than half an hour is fed in its place.
  const second = energyForWidget(first.held, answer(1900, ['steps']), null, today, noon + 1_000);
  assert.equal(second.use, null);
  assert.equal(second.withheld, true);
});

test('#4547 widget: a held answer is dropped when time passes, with no new answer to prompt it', () => {
  const good = answer(2500);
  const marked = answer(1900, ['steps']);
  const held = energyForWidget<Energy>(null, good, noon, today, noon).held;
  assert.equal(heldExpiresIn(held, noon), HELD_COPY_MS + 1);
  assert.equal(energyForWidget(held, marked, null, today, noon + HELD_COPY_MS).use, good);
  assert.equal(energyForWidget(held, marked, null, today, noon + HELD_COPY_MS + 1).use, null);
  assert.equal(heldExpiresIn(null, noon), null);
});

test('#4547 widget: with a marked answer and nothing held the macro targets are withheld too', () => {
  const marked = answer(1900, ['steps']);
  assert.equal(energyForWidget<Energy>(null, marked, null, today, noon).withheld, true);
  assert.equal(energyForWidget<Energy>(null, null, null, today, noon).withheld, false, 'not loaded yet is as before');
  assert.equal(energyForWidget<Energy>(null, answer(2500), noon, today, noon).withheld, false);
});

test('#4547 widget: the models written take the budget and the macro targets from the answer given', () => {
  const targets = { proteinG: 150, carbsG: 250, fatG: 70 };
  const scaled = { proteinG: 120, carbsG: 200, fatG: 60 };
  const base = { totals, recordedIntake: null, targets };
  const full = answer(2500) as Energy & { macroTargets?: unknown };
  const withScaled = { ...full, macroTargets: { scaled } } as never;
  const given = widgetEnergyModels({ ...base, energy: withScaled, withheld: false });
  assert.equal(given.budget.goal, 2500);
  assert.equal(given.energy.remaining, 2500 - 1260);
  assert.deepEqual(given.energy.targets, scaled, 'the answer\'s scaled targets win');
  assert.deepEqual(budgetEnergyModelTargets(given.budget), {}, 'the calories-only model has no macro targets');
  const none = widgetEnergyModels({ ...base, energy: null, withheld: false });
  assert.deepEqual(none.energy.targets, targets, 'not loaded yet: the stored targets, as before');
  assert.equal(none.energy.goal, null);
  const withheld = widgetEnergyModels({ ...base, energy: null, withheld: true });
  assert.deepEqual(withheld.energy.targets, {}, 'a marked answer with nothing held: no macro targets either');
  assert.equal(withheld.energy.goal, null);
});
const budgetEnergyModelTargets = (m: { targets: unknown }) => m.targets;

// The hook: rendered, so what it holds, stores and re-checks is real.
const dom = await loadDom([]);
const { useHeldEnergy } = await import(here('../../src/features/widgets/use-held-energy.ts'));
let seen: { energy: Energy | null; withheld: boolean }[] = [];
let renderLimit = Infinity;
function Probe({ data, at }: { data: Energy | null; at: number | null }) {
  if (seen.length > renderLimit) throw new Error('re-rendering without end');
  seen.push(useHeldEnergy(data, at, today));
  return null;
}
const render = (data: Energy | null, at: number | null) =>
  dom.act(async () => dom.root.render(dom.h(Probe, { data, at })));
const last = () => seen[seen.length - 1];

test('#4547 widget hook: keeps the good answer while a marked one arrives, then drops it when its time runs out', async () => {
  seen = [];
  const good = answer(2500);
  await render(good, Date.now() - HELD_COPY_MS + 250);
  assert.equal(last().energy, good);
  await render(answer(1900, ['steps']), null);
  assert.equal(last().energy, good, 'held: the lower budget is not used');
  assert.equal(last().withheld, false);
  await dom.act(async () => dom.wait(450));
  assert.equal(last().energy, null, 'dropped by the clock alone, with no new answer');
  assert.equal(last().withheld, true);
});

test('#4547 widget hook: a six-hour-old saved answer is not held against a fresh marked one, and a new good answer is seen', async () => {
  seen = [];
  const old = answer(2500);
  await render(old, Date.now() - 6 * 60 * 60_000);
  assert.equal(last().energy, old, 'given as on main');
  await render(answer(1900, ['steps']), null);
  assert.equal(last().energy, null);
  assert.equal(last().withheld, true);
  const fresh = answer(2600);
  await render(fresh, Date.now());
  assert.equal(last().energy, fresh);
  assert.equal(last().withheld, false);
});

test('#4547 widget: an unmarked answer with no usable time is shown but never held', () => {
  const good = answer(2500);
  for (const at of [null, Number.NaN, Number.POSITIVE_INFINITY]) {
    const picked = energyForWidget<Energy>(null, good, at, today, noon);
    assert.equal(picked.use, good);
    assert.equal(picked.held, null);
    // Not held, so a marked answer after it has nothing to fall back on.
    assert.equal(energyForWidget(picked.held, answer(1900, ['steps']), null, today, noon + 1_000).use, null);
  }
});

test('#4547 widget hook: an unmarked answer with no time settles on a ticking clock', { timeout: 5_000 }, async () => {
  seen = [];
  const realNow = Date.now;
  let tick = noon;
  Date.now = () => (tick += 1_000);
  const good = answer(2500);
  let failure: unknown = null;
  try {
    // Fails by assertion, not by hanging: the probe stops a render loop after a hundred passes.
    renderLimit = 100;
    await render(good, null);
    await dom.act(async () => dom.wait(50));
  } catch (cause) {
    failure = cause;
  } finally {
    Date.now = realNow;
    renderLimit = Infinity;
  }
  assert.equal(failure, null, 'rendered without a loop');
  assert.ok(seen.length < 20, `${seen.length} renders`);
  assert.equal(last().energy, good);
});
