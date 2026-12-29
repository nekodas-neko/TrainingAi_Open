// #5331. The review's figures against what the store will hold, through the phone's own save rules.
// Made-up foods and figures.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { validFood } from '../src/features/nutrition/data/food-values.ts';
import { scaleFood, totals } from '../src/features/nutrition/data/models.ts';
import { portionRefine } from '../src/features/nutrition/data/portion-refine.ts';
import { draftTotals, sharedMealDraft } from '../src/features/nutrition/data/recipes.ts';
import {
  editedFields,
  perIngredientEntries,
  shownAmount,
  shownFields,
  type LoggedDraft,
} from '../src/features/nutrition/data/scan-response.ts';

const per100 = (name: string, weightG: number, kcal: number, p: number, c: number, f: number, stated = false) => ({
  name, weightG, caloriesPer100g: kcal, proteinPer100g: p, carbsPer100g: c, fatPer100g: f,
  ...(stated ? { statedEnergy: true } : {}),
});
const ai = (ingredients: LoggedDraft['ingredients']): LoggedDraft => ({ ingredients, scanSource: 'ai', source: 'ai' });
const pooled = (draft: LoggedDraft) =>
  Object.fromEntries(Object.entries(draftTotals(draft.scanSource, draft.ingredients)).map(([k, v]) => [k, String(v)]));
/** What the diary holds after the store's own repair and rounding. */
const stored = (draft: LoggedDraft, quantity = 1) =>
  totals(
    perIngredientEntries(draft, quantity)!.map((e, i) =>
      scaleFood(validFood(e, `60000000-0000-4000-8000-${String(i).padStart(12, '0')}`).snapshot, e.quantityMultiplier),
    ),
  );
const agrees = (draft: LoggedDraft, quantity = 1) => {
  const shown = shownAmount(draft, { calories: 0, proteinG: 0, carbsG: 0, fatG: 0 }, quantity).value;
  const held = stored(draft, quantity);
  for (const key of ['calories', 'proteinG', 'carbsG', 'fatG'] as const) {
    assert.ok(Math.abs(shown[key] - held[key]) < 1e-6, `${key}: shown ${shown[key]}, stored ${held[key]}`);
  }
  return shown;
};

describe('the scan review’s total (#5331)', () => {
  it('agrees with the stored rows over 2,000 made-up meals', () => {
    let seed = 5331;
    const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let n = 0; n < 2000; n++) {
      const meal = Array.from({ length: 2 + Math.floor(next() * 5) }, (_, i) =>
        per100(`Q5331 ${i}`, Math.round(next() * 5000) / 10, Math.round(next() * 900),
          Math.round(next() * 500) / 10, Math.round(next() * 500) / 10, Math.round(next() * 300) / 10));
      agrees(ai(meal), [0.5, 1, 1.5, 2, 0.33][n % 5]);
    }
  });

  it('keeps a drink’s alcohol calories (#5267)', () => {
    const drink = ai([per100('Q5331 rum', 30, 231, 0, 0, 0, true), per100('Q5331 cola', 200, 42, 0, 10.6, 0)]);
    assert.equal(agrees(drink).calories, 153);
    assert.equal(shownFields(pooled(drink), drink).calories, '153');
  });

  it('handles a meal of tiny ingredients, and one very large one', () => {
    assert.equal(agrees(ai([per100('a', 0.3, 130, 2.7, 28, 0.3), per100('b', 0.2, 90, 1, 2, 0)])).calories, 0);
    // One row is capped at 3,000 kcal by the save, so the review says so too.
    assert.equal(agrees(ai([per100('a', 1000, 500, 20, 60, 20), per100('b', 100, 90, 1, 2, 0)])).calories, 3012);
  });

  it('shows a friend’s label as its hand-entered rows, calories filled from macros where it has none', () => {
    const label = sharedMealDraft({
      name: 'Q5331 shared', servings: 1, rolled: 0,
      ingredients: [
        { name: 'a', weightG: 100, calories: 0, proteinG: 10, carbsG: 10, fatG: 0 },
        { name: 'b', weightG: 100, calories: 100, proteinG: 1, carbsG: 2, fatG: 0 },
      ],
    } as never);
    const draft = { ingredients: label.ingredients, scanSource: label.scanSource, source: 'text' };
    assert.equal(agrees(draft).calories, 180);
    assert.equal(label.totals.calories, 100, 'the draft’s own figure, which the review showed before');
  });

  it('follows a portion correction, and leaves the draft’s own figures pooled', () => {
    const meal = ai([per100('rice', 200, 130, 2.7, 28, 0.3), per100('sauce', 100, 90, 1, 2, 0)]);
    const fields = { servingSizeG: '300', ...pooled(meal) };
    const doubled = portionRefine('2 servings', fields, meal.ingredients, (r) => draftTotals('ai', r))!;
    const after = ai(doubled.ingredients);
    assert.equal(doubled.fields.calories, '700');
    assert.equal(shownFields(doubled.fields, after).calories, '544');
    assert.equal(agrees(after).calories, 544);
  });

  it('hands back what the box sent when there is nothing to put back', () => {
    const one = ai([per100('rice', 200, 130, 2.7, 28, 0.3)]);
    const fields = { name: 'a', calories: '260', proteinG: '5.4', carbsG: '56', fatG: '0.6' };
    const renamed = { ...fields, name: 'b' };
    assert.equal(editedFields(renamed, fields, one).fields, renamed);
    // Several ingredients: the pooled total goes back into the draft, in a copy.
    const meal = ai([per100('rice', 200, 130, 2.7, 28, 0.3), per100('sauce', 100, 90, 1, 2, 0)]);
    const draft: Record<string, string> = { name: 'a', ...pooled(meal) };
    const box: Record<string, string> = { ...shownFields(draft, meal), name: 'b' };
    const back = editedFields(box, draft, meal);
    assert.deepEqual(back, { fields: { ...draft, name: 'b' }, editedTotal: false });
    assert.equal(box.calories, '272', 'what the box sent is not changed');
  });

  it('shows a single food’s own figures, the very same object', () => {
    const one = ai([per100('rice', 200, 130, 2.7, 28, 0.3)]);
    const fields = { calories: '999' };
    assert.equal(shownFields(fields, one), fields);
    assert.equal(perIngredientEntries(one, 1), null);
  });
});
