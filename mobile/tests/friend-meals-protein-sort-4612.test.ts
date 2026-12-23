import assert from 'node:assert/strict';
import { test } from 'node:test';
import { byProtein, proteinDensity, proteinPer100Kcal } from '../src/features/social/data/friend-meals.ts';
import { MOVED_TRIALS, trialById } from '../src/features/trials/registry.ts';

// #4612 group 6: Friends' meals by protein is a sort inside a friend's shared meals. Made-up names and numbers only.
const entry = (name: string, servings: number, ingredients: { calories: number; proteinG: number }[]) => ({
  meal: { name, servings, rolled: 0, ingredients: ingredients.map((i, n) => ({ name: `Item ${n}`, weightG: 100, carbsG: 10, fatG: 5, ...i })) },
});
const BOWL = entry('Test chicken rice bowl', 1, [{ calories: 330, proteinG: 62 }, { calories: 190, proteinG: 4 }]);
const SOUP = entry('Test lentil soup', 2, [{ calories: 700, proteinG: 52 }, { calories: 100, proteinG: 4 }]);
const WRAP = entry('Test egg wrap', 1, [{ calories: 300, proteinG: 38 }]);
const WATER = entry('Test water', 1, [{ calories: 0, proteinG: 0 }]);

test('the figure is the old Trial’s: the whole recipe’s protein over its calories, one decimal', () => {
  assert.equal(proteinDensity(BOWL.meal), '12.7 g protein per 100 kcal');
  assert.equal(proteinDensity(SOUP.meal), '7.0 g protein per 100 kcal');
  assert.equal(proteinPer100Kcal(WATER.meal), null);
  assert.equal(proteinDensity(WATER.meal), null);
});

test('highest first, equal figures by name, a meal with no calories last and still listed', () => {
  const given = [SOUP, WATER, BOWL, WRAP];
  assert.deepEqual(byProtein(given).map((e) => e.meal.name), ['Test chicken rice bowl', 'Test egg wrap', 'Test lentil soup', 'Test water']);
  assert.equal(given[0], SOUP, 'the list as the friend saved it is not reordered');
});

test('the old Trial is in the moved list and says where it went', () => {
  assert.equal(trialById('friends-meals-protein'), null);
  assert.equal(MOVED_TRIALS.find((m) => m.id === 'friends-meals-protein')?.place, 'friends');
});
