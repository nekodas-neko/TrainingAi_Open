import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// #4364 item 3: every signed-out "Connect your account" action opens the Account screen and says "Sign in".

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

const screens = [
  'features/home/screens/HomeScreen.tsx',
  'features/health/screens/HealthScreen.tsx',
  'features/nutrition/screens/NutritionScreen.tsx',
  'features/workouts/screens/WorkoutScreen.tsx',
  'features/workouts/screens/SessionScreen.tsx',
  'features/workouts/screens/WorkoutLogScreen.tsx',
  'features/activities/screens/CardioScreen.tsx',
  'features/social/components/FriendsPanel.tsx',
];

for (const path of screens) {
  test(`${path}: the signed-out action is "Sign in" and opens Account`, () => {
    const src = read(path);
    assert.match(src, /openAccount/);
    assert.doesNotMatch(src, /Account (&|and) settings|Account settings/);
    assert.doesNotMatch(src, /openSettings/);
    assert.match(src, /(title|action)="Sign in"|'Sign in'/);
  });
}

test('the app wires each one to the Account screen', () => {
  const app = read('app/App.tsx');
  const opens = app.match(/openAccount=\{\(\) => open\(\{ screen: 'more-account' \}\)\}/g) ?? [];
  // Home, Health, Workout, Nutrition, workout log, session, cardio, and More's own.
  assert.ok(opens.length >= 8, `found ${opens.length}`);
  assert.doesNotMatch(app, /openSettings=\{openSettings\}[\s\S]{0,40}openWorkout=\{openWorkout\}/);
});
