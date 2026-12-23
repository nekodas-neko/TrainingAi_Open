import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { friends, library } from './fixtures/friend-meals-screen-stubs-4612.ts';

// #4612: the Newest / Protein switch on a friend's shared meals, drawn for real. Made-up names and numbers.
const stubs = here('./friend-meals-screen-stubs-4612.ts');
const dom = await loadDom([
  {
    from: here('../../src/features/social/screens/FriendMealsScreen.tsx'),
    to: stubs,
    specifiers: [
      'expo-crypto',
      '../../../integrations/feedback/haptics',
      '../../../shared/ui',
      '../../../shared/theme/ThemeProvider',
      '../../nutrition/data/NutritionProvider',
      '../../workouts/data/WorkoutDataProvider',
      '../components/FriendMealRow',
      '../data/useFriendMeals',
    ],
  },
]);
const { FriendMealsScreen } = await import('../src/features/social/screens/FriendMealsScreen.tsx');

const ME = '00000000-0000-4000-8000-000000000001', SAM = '00000000-0000-4000-8000-000000000002';
const meal = (mealId: string, name: string, proteinG: number) => ({
  mealId,
  savedAt: '2026-12-01T00:00:00.000Z',
  meal: { name, servings: 1, rolled: 0, ingredients: [{ name: 'Item', weightG: 100, calories: 400, proteinG, carbsG: 10, fatG: 5 }] },
});
const rows = () => [...(globalThis as unknown as { document: Document }).document.querySelectorAll('[data-row]')].map((row) => row.textContent);
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('Newest keeps the saved order and Protein puts the most protein for each 100 kcal first, with the figure', async () => {
  friends.friendships = [{ id: 'f', status: 'accepted', requesterId: ME, addresseeId: SAM, otherUser: { id: SAM, displayName: 'Sam Test', name: 'Sam Test' } }];
  library.meals = [meal('a', 'Test toast', 10), meal('b', 'Test bowl', 40)];
  await dom.act(async () => dom.root.render(dom.h(FriendMealsScreen, { userId: SAM, onBack: () => {} })));
  assert.deepEqual(rows(), ['Test toast', 'Test bowl']);
  await dom.click('Protein');
  assert.deepEqual(rows(), ['Test bowl | 10.0 g protein per 100 kcal', 'Test toast | 2.5 g protein per 100 kcal']);
  await dom.click('Newest');
  assert.deepEqual(rows(), ['Test toast', 'Test bowl']);
});
