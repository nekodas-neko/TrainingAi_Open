// #4547 group 5. The Android home-screen widget writes whatever it is given, so a marked energy answer
// (the server lost a read, so its budget and macro targets read lower) must not replace the last good
// figure it was given. Made-up numbers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HELD_COPY_MS } from '../src/features/workouts/data/WorkoutResources.ts';
import { energySpec } from '../src/features/health/data/models.ts';
import { energyForWidget, type HeldEnergy } from '../src/features/widgets/energy-hold.ts';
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
  const first = energyForWidget<Energy>(null, good, today, noon);
  assert.equal(first.use, good);
  const marked = answer(1900, ['steps']);
  const second = energyForWidget(first.held, marked, today, noon + 5 * 60_000);
  assert.equal(second.use, good, 'the good answer is still the one written');
  assert.equal(written(second.use), written(first.use), 'the snapshot the widget gets is the same');
  assert.notEqual(written(marked), written(good), 'the lower figure would have changed it');
});

test('#4547 widget: with no good answer held, or past half an hour, a marked one is not used', () => {
  const marked = answer(1900, ['steps']);
  assert.equal(energyForWidget<Energy>(null, marked, today, noon).use, null);
  const held: HeldEnergy<Energy> = { good: answer(2500), date: today, at: noon };
  assert.equal(energyForWidget(held, marked, today, noon + HELD_COPY_MS + 1).use, null);
  assert.equal(energyForWidget(held, marked, today, noon - 1).use, null, 'a clock set back is not held');
});

test('#4547 widget: never crosses the day, and a healthy answer replaces a held one', () => {
  const held: HeldEnergy<Energy> = { good: answer(2500), date: '2026-12-09', at: noon - 60_000 };
  const marked = answer(1900, ['steps']);
  assert.equal(energyForWidget(held, marked, today, noon).use, null);
  assert.equal(energyForWidget(held, answer(2500, undefined, '2026-12-09'), today, noon).use, null);
  const healthy = answer(2600);
  const current: HeldEnergy<Energy> = { good: answer(2500), date: today, at: noon };
  const next = energyForWidget(current, healthy, today, noon + 60_000);
  assert.equal(next.use, healthy);
  assert.equal(next.held?.good, healthy);
});

test('#4547 widget: an unmarked answer is written exactly as before', () => {
  const healthy = answer(2500);
  assert.equal(energyForWidget<Energy>(null, healthy, today, noon).use, healthy);
  assert.equal(energyForWidget<Energy>(null, null, today, noon).use, null);
});
