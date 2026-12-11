import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// #4372: every signed-out "Connect your account" card offers the Sign in action, and no screen tells
// a person to go and find Account & settings themselves.

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

test('the shared signed-out card offers Sign in through the Account route', () => {
  const src = read('features/workouts/components/ResourceStatus.tsx');
  assert.match(src, /useOpenAccount\(\)/);
  assert.match(src, /action=\{openAccount \? 'Sign in' : undefined\}/);
  assert.match(src, /onAction=\{openAccount \?\? undefined\}/);
});

test('the app opens the Account screen for every detail screen it draws', () => {
  const app = read('app/App.tsx');
  assert.match(app, /<OpenAccountProvider open=\{\(\) => open\(\{ screen: 'more-account' \}\)\}>/);
});

test('the Running plan card offers Sign in', () => {
  const src = read('features/activities/screens/RunningScreen.tsx');
  assert.match(src, /message="Sign in to set up a running plan\."\s+action="Sign in"\s+onAction=\{openAccount\}/);
});

for (const name of ['ProfileDetailsScreen', 'ProfileGoalsScreen']) {
  test(`${name} offers Sign in instead of pointing at Account & settings`, () => {
    const src = read(`features/settings/screens/${name}.tsx`);
    assert.doesNotMatch(src, /Sign in from Account & settings/);
    assert.match(src, /<AppButton title="Sign in" onPress=\{openAccount\} \/>/);
    assert.match(read('app/App.tsx'), new RegExp(`<${name}[\\s\\S]{0,300}?openAccount=`));
  });
}
