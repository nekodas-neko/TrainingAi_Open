import assert from 'node:assert/strict';
import { beforeEach, after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control, reset } from './fixtures/trials-group-d-stubs.ts';
import { meals, resetMeals } from './fixtures/trials-friends-meals-stubs.ts';
import { mealFriends, mealRows, proteinPer100Kcal, type FriendOutcome } from '../src/features/trials/data/friends-meals-protein.ts';

// #4852 item 2: Friends' meals by protein. Made-up names and numbers only.
const stubs = here('./trials-friends-meals-stubs.ts');
const src = (file: string) => here(`../../src/features/${file}`);
const dom = await loadDom([
  {
    from: src('trials/screens/FriendsMealsProteinTrialScreen.tsx'),
    to: stubs,
    specifiers: [
      '../../../shared/ui',
      '../../../shared/theme/ThemeProvider',
      '../../social/data/FriendMealLibraries',
      '../../social/data/useFriendMeals',
      '../../workouts/data/WorkoutDataProvider',
      '../../workouts/WorkoutProvider',
      '../data/useTrials',
      '../data/useTrialResource',
      '../components/InlineRetry',
      '../components/TrialOff',
      '../components/TrialLinks',
    ],
  },
]);
const { FriendsMealsProteinTrialScreen } = await import('../src/features/trials/screens/FriendsMealsProteinTrialScreen.tsx');
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const settle = () => dom.act(async () => dom.wait(10));
const render = async () => {
  await dom.act(async () => dom.root.render(dom.h(FriendsMealsProteinTrialScreen, { onBack: () => {} })));
  await settle();
};

type Ing = { calories: number; proteinG: number };
const entry = (mealId: string, name: string, servings: number, ingredients: Ing[]) => ({
  mealId,
  savedAt: '2026-12-01T00:00:00.000Z',
  meal: { name, servings, rolled: 0, ingredients: ingredients.map((i, n) => ({ name: `Item ${n}`, weightG: 100, carbsG: 10, fatG: 5, ...i })) },
});
const friendship = (n: number, name: string, status = 'accepted') => ({
  id: `fs-${n}`,
  requesterId: 'me',
  addresseeId: `user-${n}`,
  status,
  createdAt: 'x',
  updatedAt: 'x',
  otherUser: { id: `user-${n}`, displayName: name, name, avatar: null, friendCode: null, equippedTitle: null },
});
// 66 g protein in 520 kcal: 12.7 g for each 100 kcal.
const BOWL = entry('m-1', 'Test chicken rice bowl', 1, [{ calories: 330, proteinG: 62 }, { calories: 190, proteinG: 4 }]);
// 56 g in 800 kcal over 2 portions: 7.0 g for each 100 kcal, 28 g and 400 kcal a portion.
const SOUP = entry('m-2', 'Test lentil soup', 2, [{ calories: 700, proteinG: 52 }, { calories: 100, proteinG: 4 }]);
// Also 12.7: the name decides the order against the bowl.
const WRAP = entry('m-3', 'Test egg wrap', 1, [{ calories: 300, proteinG: 38 }]);
const WATER = entry('m-4', 'Test water', 1, [{ calories: 0, proteinG: 0 }]);

beforeEach(async () => {
  // Each test starts from a screen that is not mounted, so no answer is held over from the last.
  await dom.act(async () => dom.root.render(null));
  reset();
  resetMeals();
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('protein for each 100 kcal comes from the whole recipe, and a meal with no calories has none', () => {
  assert.equal(Math.round(proteinPer100Kcal(BOWL.meal)! * 10) / 10, 12.7);
  assert.equal(Math.round(proteinPer100Kcal(SOUP.meal)! * 10) / 10, 7);
  assert.equal(proteinPer100Kcal(WATER.meal), null);
  assert.equal(proteinPer100Kcal({ name: 'x', servings: 1, rolled: 0, ingredients: [] }), null);
});

test('a full list: highest protein first, equal figures by name, a portion’s figures beside the density', () => {
  const friends = mealFriends([friendship(1, 'Sam Test'), friendship(2, 'Priya Test')] as never);
  const outcomes: Record<string, FriendOutcome> = {
    'user-1': { kind: 'meals', meals: [SOUP, BOWL] as never },
    'user-2': { kind: 'meals', meals: [WRAP, WATER] as never },
  };
  const rows = mealRows(friends, outcomes);
  assert.deepEqual(rows.map((r) => r.title), ['Sam Test: Test chicken rice bowl', 'Priya Test: Test egg wrap', 'Sam Test: Test lentil soup']);
  assert.equal(rows[0].subtitle, '66 g protein, 520 kcal · 12.7 g protein per 100 kcal');
  assert.equal(rows[2].subtitle, '28 g protein, 400 kcal a portion · 7.0 g protein per 100 kcal');
  assert.equal(rows[2].spoken, 'Sam Test: Test lentil soup, 28 g protein, 400 kcal a portion, 7.0 g protein per 100 kcal.');
  assert.ok(rows.every((r) => !/fs-|user-|m-\d/.test(`${r.title} ${r.subtitle} ${r.spoken}`)), 'no id is in a row’s text');
});

test('a short list and an empty one: a friend with sharing off, a failed friend and a friend with no meals add nothing', () => {
  const friends = mealFriends([friendship(1, 'Sam Test'), friendship(2, 'Priya Test'), friendship(3, 'Jo Test'), friendship(4, 'Lee Test', 'pending')] as never);
  const some = mealRows(friends, { 'user-1': { kind: 'meals', meals: [BOWL] as never }, 'user-2': { kind: 'off' }, 'user-3': { kind: 'failed' } });
  assert.deepEqual(some.map((r) => r.title), ['Sam Test: Test chicken rice bowl']);
  assert.deepEqual(mealRows(friends, { 'user-1': { kind: 'meals', meals: [] }, 'user-2': { kind: 'off' } }), []);
  assert.deepEqual(mealRows(friends, {}), []);
  assert.deepEqual(friends.map((f) => f.name), ['Jo Test', 'Priya Test', 'Sam Test'], 'only accepted friends, A to Z');
});

const setUp = () => {
  control.reads['/api/friends'] = { data: { friendships: [friendship(1, 'Sam Test'), friendship(2, 'Priya Test'), friendship(3, 'Jo Test')] } };
};

test('rendered: the list, one labelled stop a row, and a tap opens that friend’s meals without showing an id', async () => {
  setUp();
  meals.libraries['fs-1'] = { meals: [SOUP, BOWL] };
  meals.libraries['fs-2'] = { meals: [WRAP, WATER] };
  meals.libraries['fs-3'] = { unavailable: true };
  await render();
  await settle();
  const rows = [...doc().querySelectorAll('[data-row]')];
  assert.equal(rows.length, 3, 'a friend with sharing off and a meal with no calories are left out');
  assert.deepEqual(rows.map((r) => r.getAttribute('aria-label')), [
    'Sam Test: Test chicken rice bowl, 66 g protein, 520 kcal, 12.7 g protein per 100 kcal.',
    'Priya Test: Test egg wrap, 38 g protein, 300 kcal, 12.7 g protein per 100 kcal.',
    'Sam Test: Test lentil soup, 28 g protein, 400 kcal a portion, 7.0 g protein per 100 kcal.',
  ]);
  assert.match(text(), /3 meals from 2 friends\./);
  assert.doesNotMatch(text(), /Jo Test/, 'a friend with sharing off is not named');
  assert.doesNotMatch(text(), /fs-|user-|m-\d|acct-/, 'no id is rendered');
  await dom.act(async () => (rows[1] as HTMLElement).click());
  assert.deepEqual(meals.opened, ['user-2']);
});

test('rendered: friends are read one at a time, in name order, and only while the Trial is on', async () => {
  setUp();
  meals.libraries['fs-3'] = { loading: true };
  await render();
  assert.deepEqual(meals.asked, ['fs-3'], 'Jo Test first, and no one else until Jo Test has answered');
  meals.libraries['fs-3'] = { meals: [BOWL] };
  await render();
  assert.deepEqual(meals.asked, ['fs-3', 'fs-2'], 'the next friend only now');
  meals.libraries['fs-2'] = { unavailable: true };
  await render();
  assert.deepEqual(meals.asked, ['fs-3', 'fs-2', 'fs-1']);
  reset();
  resetMeals();
  control.gate = 'off';
  setUp();
  await render();
  assert.equal(text(), 'off');
  assert.deepEqual(meals.asked, [], 'switched off, nobody’s meals are asked for');
});

test('rendered: one friend’s failed read keeps the others shown and has its own named Retry', async () => {
  setUp();
  meals.libraries['fs-1'] = { meals: [BOWL] };
  meals.libraries['fs-2'] = { error: 'Could not load these meals.' };
  meals.libraries['fs-3'] = { meals: [SOUP] };
  await render();
  await settle();
  assert.equal(doc().querySelectorAll('[data-row]').length, 2);
  assert.match(text(), /Couldn’t load Priya Test’s meals\. Check your connection and try again\./);
  const retry = [...doc().querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Retry Priya Test’s meals');
  assert.ok(retry, 'the Retry names the friend for TalkBack');
  await dom.act(async () => (retry as HTMLElement).click());
  assert.deepEqual(meals.refreshed, ['fs-2']);
});

test('rendered: no friends, and friends who share nothing, each say so', async () => {
  control.reads['/api/friends'] = { data: { friendships: [] } };
  await render();
  assert.match(text(), /No friends yet/);
  reset();
  resetMeals();
  setUp();
  meals.libraries['fs-1'] = { unavailable: true };
  meals.libraries['fs-2'] = { meals: [] };
  meals.libraries['fs-3'] = { unavailable: true };
  await render();
  await settle();
  await render();
  assert.match(text(), /No shared meals yet/);
  assert.equal(doc().querySelectorAll('[data-row]').length, 0);
});

test('rendered: leaving the screen drops every friend’s meals it read, and the next visit reads again', async () => {
  setUp();
  meals.libraries['fs-1'] = { meals: [BOWL] };
  meals.libraries['fs-2'] = { meals: [SOUP] };
  meals.libraries['fs-3'] = { meals: [WRAP] };
  await render();
  await settle();
  assert.equal(doc().querySelectorAll('[data-row]').length, 3);
  await dom.act(async () => dom.root.render(null));
  assert.deepEqual([...meals.forgotten].sort(), ['fs-1', 'fs-2', 'fs-3']);
  assert.equal(text(), '', 'nothing of a friend’s is left on screen');
});

test('rendered: a failed friends list is the shared failed-read card with Retry', async () => {
  control.reads['/api/friends'] = { data: null, error: 'x' };
  await render();
  assert.match(text(), /Couldn’t load your friends/);
  await dom.click('Retry');
  assert.ok(control.refreshed >= 1);
});
