// #5267. A scanned drink keeps its alcohol's calories on the phone. Made-up foods and figures.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { sanitiseFoodItemNutrition } from '@trainingai/shared/nutrition/scan-totals';
import { normaliseFood } from '../src/features/nutrition/data/food-values.ts';
import { portionRefine } from '../src/features/nutrition/data/portion-refine.ts';
import { draftTotals, ingredientItems, recipeTotals } from '../src/features/nutrition/data/recipes.ts';
import {
  ingredientEntries,
  readFoodScan,
  savedSource,
  scanBasis,
  scanSource,
} from '../src/features/nutrition/data/scan-response.ts';

// The server's answer for a drink its repair would cut: checked figures, `statedEnergy`, no `origin`.
const drink = (name: string, weightG: number, kcal: number, carbs: number, alcoholic: boolean) => ({
  name, weightG, caloriesPer100g: kcal, proteinPer100g: 0, carbsPer100g: carbs, fatPer100g: 0,
  ...(alcoholic ? { statedEnergy: true } : {}),
});
const LAGER = drink('Q5267 lager', 375, 40, 3.2, true);
const RUM = drink('Q5267 rum', 30, 231, 0, true);
const COLA = drink('Q5267 cola', 200, 42, 10.6, false);
const answer = (ingredients: object[], calories: number, carbsG: number, origin?: 'photo') =>
  readFoodScan({
    name: 'Q5267 drink', servingSizeG: 375, calories, proteinG: 0, carbsG, fatG: 0, ingredients,
    ...(origin ? { origin } : {}),
  })[0];

let n = 0;
const uuid = () => `30000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;

describe('a scanned drink on the phone (#5267)', () => {
  it('saves the single food at 150 kcal, and again after the upload repair', () => {
    const scan = answer([LAGER], 150, 12);
    const source = savedSource(scanSource(scan), scanBasis(scan), scanBasis(scan), 'ai');
    assert.equal(source, 'manual');
    const food = normaliseFood({ ...scan, source, quantityMultiplier: 1 }, uuid());
    assert.equal(food.calories, 150);
    assert.equal(sanitiseFoodItemNutrition(food, food.source).calories, 150);
  });

  it('keeps each ingredient when a mixed drink is logged, with or without an origin', () => {
    for (const source of ['ai', 'manual']) {
      const entries = ingredientEntries([RUM, COLA], 1, source);
      assert.deepEqual(entries.map((e) => sanitiseFoodItemNutrition(e, e.source).calories), [69, 84]);
      assert.equal(entries[0].source, 'manual');
      assert.equal(entries[1].source, source);
    }
  });

  it('saves a mixed meal as one food without cutting it, and its ingredients by their own source', () => {
    // A meal of food and drink keeps its origin; the meal as one food would be cut to 84 kcal.
    const scan = answer([RUM, COLA], 153, 21, 'photo');
    assert.equal(scanSource(scan), 'ai');
    const whole = savedSource(scanSource(scan), scanBasis(scan), scanBasis(scan), 'ai', [RUM, COLA]);
    assert.equal(whole, 'manual');
    assert.equal(normaliseFood({ ...scan, source: whole, quantityMultiplier: 1 }, uuid()).calories, 153);
    assert.deepEqual(ingredientEntries([RUM, COLA], 1, scanSource(scan)).map((e) => e.source), ['manual', 'ai']);
  });

  it('keeps them in My foods, as a saved recipe', () => {
    const items = ingredientItems([LAGER], 1, uuid);
    assert.equal(recipeTotals(items, []).calories, 150);
    assert.equal(items[0].food?.source, 'manual');
  });

  it('keeps them when the amount changes', () => {
    assert.equal(draftTotals('manual', [{ ...LAGER, weightG: 750 }]).calories, 300);
    const fields = { servingSizeG: '375', calories: '150', proteinG: '0', carbsG: '12', fatG: '0' };
    const doubled = portionRefine('2 servings', fields, [LAGER]);
    assert.equal(doubled?.fields.calories, '300');
  });

  it('a food with no alcohol is stored as before', () => {
    const scan = answer([drink('Q5267 bread', 375, 260, 65, false)], 975, 244, 'photo');
    assert.equal(scanSource(scan), 'ai');
    assert.equal(ingredientEntries([COLA, COLA], 1, 'ai')[0].source, 'ai');
  });
});
