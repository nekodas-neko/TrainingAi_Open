import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  cardioPlanMode,
  currentPlanChoice,
  planChoiceButton,
  planChoiceReady,
} from '../src/features/activities/data/cardio-plan-view.ts';

// #4572 item 4. "Change plan" always opened on Walking, so a runner was one tap from replacing a
// running plan. It now opens on the plan you have, says so, and that choice starts nothing.
const src = await readFile(new URL('../src/features/activities/screens/CardioPlanScreen.tsx', import.meta.url), 'utf8');

test('the current plan seeds the choice: running plan, walking plan, none', () => {
  assert.equal(currentPlanChoice(cardioPlanMode({ goalKind: 'distance', frameworkKey: null } as never)), 'running');
  assert.equal(currentPlanChoice(cardioPlanMode({ goalKind: 'walking', frameworkKey: null } as never)), 'walking');
  assert.equal(currentPlanChoice(cardioPlanMode(undefined)), null);
});

test('on the plan you have the button only keeps it; the other tile still starts', () => {
  assert.equal(planChoiceButton('running', 'running'), 'Keep this plan');
  assert.equal(planChoiceButton('walking', 'walking'), 'Keep this plan');
  assert.equal(planChoiceButton('walking', 'running'), 'Start walking plan');
  assert.equal(planChoiceButton('running', 'walking'), 'Choose a running goal');
});

test('with no plan the screen behaves as before', () => {
  assert.equal(planChoiceButton('walking', null), 'Start walking plan');
  assert.equal(planChoiceButton('running', null), 'Choose a running goal');
  assert.match(src, /picked \?\? current \?\? 'walking'/);
});

test('the screen starts nothing when the choice is the current plan, and marks both tiles alike', () => {
  const go = src.slice(src.indexOf('async function go()'), src.indexOf('return (\n    <PageLayout'));
  assert.ok(go.indexOf('choice === current') < go.indexOf('openRunningGoals()'));
  assert.ok(go.indexOf('choice === current') < go.indexOf("'POST'"));
  assert.match(go, /choice === current\) \{\s*onBack\(\);\s*return;/);
  assert.match(src, /tile\.key === current && <Badge label=\{CURRENT_PLAN_LABEL\}/);
  assert.doesNotMatch(src, /'forward'/);
});

test('the walking POST is unchanged', () => {
  assert.match(src, /write\('POST', '\/api\/running-plan', \{ goalKind: 'walking' \}, paths\)/);
});

test('nothing can be started until the plan read has answered', () => {
  // Loading, or failed with nothing saved: the screen does not know what a start would replace.
  assert.equal(planChoiceReady(null), false);
  assert.equal(planChoiceReady(undefined), false);
  // An answer, with or without a plan in it.
  assert.equal(planChoiceReady({ plan: null }), true);
  assert.equal(planChoiceReady({ plan: { goalKind: 'distance' } }), true);
  assert.match(src, /const ready = planChoiceReady\(state\.data\);/);
  assert.match(src, /disabled=\{!ready\}/);
  const go = src.slice(src.indexOf('async function go()'), src.indexOf('return (\n    <PageLayout'));
  assert.ok(go.indexOf('if (!ready) return;') >= 0 && go.indexOf('if (!ready) return;') < go.indexOf("'POST'"));
});
