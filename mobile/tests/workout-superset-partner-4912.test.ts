import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { createElement, type ReactElement } from 'react';
import { loadCard, render } from './fixtures/session-screen-harness.ts';
import { planStartModel } from '../src/features/workouts/data/plan-start.ts';

// #4912: the superset badge names its partner(s), from the program's own `supersetGroup`.
const at = (path: string) => new URL(path, import.meta.url).href;
const parent = at('../src/features/workouts/components/SessionExerciseList.tsx');
const stubs = at('./fixtures/unit-and-rm-stubs.ts');
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === parent && /^(react-native|(\.\.\/)+shared\/.*|\.\/ExerciseHeading|\.\.\/logging\/WorkoutJournalProvider)$/.test(specifier))
      return { url: stubs, shortCircuit: true };
    return next(specifier, context);
  },
});
const server = 'react-dom/server';
const { renderToStaticMarkup } = (await import(server)) as { renderToStaticMarkup: (element: ReactElement) => string };
const { SessionExerciseList } = await import('../src/features/workouts/components/SessionExerciseList.tsx');
const words = (el: ReactElement) => renderToStaticMarkup(el).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

beforeEach(() => mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 10, 23, 2) }));
afterEach(() => mock.timers.reset());

const lift = (id: string, name: string, supersetGroup: number | null) => ({
  id, name, muscles: ['chest'], sets: [{ number: 1, reps: 8, percent: 80, restSeconds: 90 }], setCount: 1,
  style: null, instructions: null, exerciseType: 'weighted', deloaded: false, lastWeights: [], equipment: [],
  estimated1rm: null, target80: null, latestWeight: null, lastSetMode: null, supersetGroup,
});
const pair = [lift('a', 'Row', 1), lift('b', 'Curl', 1), lift('c', 'Squat', null)];
const three = [lift('a', 'Row', 2), lift('b', 'Curl', 2), lift('c', 'Press', 2), lift('d', 'Squat', null)];

const list = (exercises: unknown[]) => words(createElement(SessionExerciseList, { exercises: exercises as never, onSelect: () => {} }));
const planCard = async (exercises: unknown[]) => {
  const model = planStartModel({
    aiDynamic: true, sessionId: 's1', sessionName: 'Pull', isBaseline: false,
    exercises: exercises as never, asSent: exercises as never, durationMinutes: 60, phaseDetail: null, preparing: false,
    prescription: null, prescriptionStatus: null, deloadChosen: false, active: null, units: {},
  } as never)!;
  const Card = await loadCard();
  return render(Card as never, { model, onSelect() {} }).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
};

test('a superset of two names the partner on each, in the list and in the plan card', async () => {
  const text = list(pair);
  assert.match(text, /Row.*Superset with Curl.*Curl.*Superset with Row/);
  const card = await planCard(pair);
  assert.match(card, /Superset with Curl/);
  assert.match(card, /Superset with Row/);
});

test('a superset of three names the other two', async () => {
  const text = list(three);
  assert.match(text, /Superset with Curl and Press/);
  assert.match(text, /Superset with Row and Press/);
  assert.match(text, /Superset with Row and Curl/);
  assert.match(await planCard(three), /Superset with Curl and Press/);
});

test('no superset: no badge, and a group of one reads as it did', async () => {
  assert.doesNotMatch(list([lift('a', 'Row', null), lift('b', 'Squat', null)]), /Superset/);
  assert.match(list([lift('a', 'Row', 1), lift('b', 'Squat', null)]), /Superset(?! with)/);
  assert.doesNotMatch(await planCard([lift('a', 'Row', null)]), /Superset/);
});
