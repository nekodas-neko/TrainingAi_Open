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

test('the navigation object\'s openAccount opens the Account screen', () => {
  const app = read('app/App.tsx');
  assert.match(
    app,
    /useStableCallbacks\(\{[\s\S]*?openAccount: \(\) => open\(\{ screen: 'more-account' \}\),/,
  );
});

test('every signed-out site receives an openAccount that opens Account', () => {
  const app = read('app/App.tsx');
  const direct = app.match(/openAccount=\{\(\) => open\(\{ screen: 'more-account' \}\)\}/g) ?? [];
  const viaNavigation = app.match(/openAccount=\{navigation\.openAccount\}/g) ?? [];
  // Session, workout log and cardio are pushed screens; Home, Health, Workout, Nutrition and More
  // are the retained tabs and take it from the stable navigation object.
  assert.ok(direct.length >= 3, `direct ${direct.length}`);
  assert.ok(viaNavigation.length >= 5, `via navigation ${viaNavigation.length}`);
  assert.doesNotMatch(app, /openSettings=\{navigation\.openSettings\}[\s\S]{0,40}openWorkout=/);
});
