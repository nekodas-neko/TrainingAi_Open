// #5294. The phone's plan screens show what logging the meal gives. Made-up foods and figures.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { planMealTotals } from '@trainingai/shared/nutrition/food-source';
import { logPlanMeal, type PlanLogging } from '../src/features/meal-plans/data/log-plan-meal.ts';
import { scaleFood } from '../src/features/nutrition/data/models.ts';
import { reorderDraft } from '../src/features/nutrition/data/plan-draft.ts';

const rice = {
  name: 'Q5294 rice', weightG: 200, caloriesPer100g: 130, proteinPer100g: 2.7, carbsPer100g: 28,
  fatPer100g: 0.3,
};
const invented = {
  name: 'Q5294 invented', weightG: 100, caloriesPer100g: 90, proteinPer100g: 1, carbsPer100g: 2,
  fatPer100g: 0,
};

describe('a plan meal’s total on the phone (#5294)', () => {
  it('shows the meal from the issue as it logs: 272, not 350', async () => {
    let written: Parameters<NonNullable<PlanLogging['store']>['logFoods']>[0] = [];
    await logPlanMeal(
      {
        store: { logFoods: async (entries) => void (written = entries) },
        timezone: 'Australia/Brisbane',
        view: { mealTypes: [] },
      },
      { name: 'Q5294', mealTypeId: 'lunch', ingredients: [rice, invented] } as never,
      '2026-01-01',
      () => '30000000-0000-4000-8000-000000005294',
    );
    const logged = written.reduce(
      (sum, e) => sum + scaleFood(e as never, e.quantityMultiplier).calories,
      0,
    );
    assert.equal(logged, 272);
    assert.equal(planMealTotals([rice, invented]).calories, logged);
  });

  it('totals a reordered draft the same way', () => {
    const slot = { position: 0, targetCalories: 272, targetProteinG: 6.4, targetCarbsG: 58, targetFatG: 0.6 };
    const draft = {
      variants: [{ meals: [{ ...slot, name: 'a', ingredients: [rice, invented] }] },
        { meals: [] }],
    } as never as Parameters<typeof reorderDraft>[0];
    draft.variants[0]!.meals.push({ ...draft.variants[0]!.meals[0]!, position: 1, name: 'b' });
    const m = reorderDraft(draft, 0, 1).variants[0]!.meals[0]!;
    assert.deepEqual(m.actual, planMealTotals(m.ingredients));
    assert.equal(m.actual!.calories, 272);
  });
});
