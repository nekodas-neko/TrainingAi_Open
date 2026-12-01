import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { createElement, type ReactElement } from 'react';
import { createWorkout } from '../src/features/workouts/logging/workout.ts';
import { storedLoad } from '../src/features/workouts/logging/preferences.ts';
import { loggingFixture, programId } from './logging-fixture.ts';

// #4223, rendered: the previous-session card reads the estimated 1RM in the lift's unit, and the
// date as "23 Nov", never the raw "2026-11-23".
const at = (path: string) => new URL(path, import.meta.url).href;
const parent = at('../src/features/workouts/components/PreviousSession.tsx');
const stubs = at('./fixtures/unit-and-rm-stubs.ts');
const replaced =
  /^((\.\.\/)+shared\/ui|\.\.\/logging\/WorkoutJournalProvider|\.\.\/data\/WorkoutDataProvider)$/;
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === parent && replaced.test(specifier))
      return { url: stubs, shortCircuit: true };
    return next(specifier, context);
  },
});
const server = 'react-dom/server';
const { renderToStaticMarkup } = (await import(server)) as {
  renderToStaticMarkup: (element: ReactElement) => string;
};
const { PreviousSession } = await import(parent);
const { oneRmTextIn } = await import('../src/features/workouts/logging/preferences.ts');
const { formatDateDisplay } = await import('@trainingai/shared/date-utils');

const f = loggingFixture();
const workout = createWorkout(f.session, programId, null, true, Date.UTC(2026, 10, 30, 2), f.uuid);
const words = (el: ReactElement) =>
  renderToStaticMarkup(el).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const lift = (over: Record<string, unknown>) => ({
  ...workout.exercises[0],
  exerciseType: 'weighted' as const,
  estimated1rm: 13.75,
  lastReps: [10, 10],
  lastWeights: [Number(storedLoad('22.5', 'lb')), Number(storedLoad('22.5', 'lb'))],
  lastDate: '2026-11-23',
  ...over,
});
const card = (exercise: ReturnType<typeof lift>) => words(createElement(PreviousSession, { workout, exercise }));

test('a pound lift shows its estimated 1RM in pounds, beside its sets', () => {
  const shown = card(lift({ weightUnit: 'lb' }));
  assert.match(shown, /22\.5 lb × 10/);
  assert.match(shown, /Estimated 1RM 30\.3 lb/);
  assert.doesNotMatch(shown, /13\.75 kg/);
});

test('a kilogram lift reads exactly as before', () => {
  assert.match(card(lift({ weightUnit: 'kg', estimated1rm: 82.5 })), /Estimated 1RM 82\.5 kg/);
  for (const value of [82.5, 13.75, 100.1, 0, null, undefined]) {
    assert.equal(oneRmTextIn(value, 'weighted', 'kg'), oneRmTextIn(value, 'weighted'));
  }
  assert.equal(oneRmTextIn(null, 'weighted', 'lb'), null);
  assert.equal(oneRmTextIn(0, 'weighted', 'lb'), null);
  assert.match(oneRmTextIn(70, 'bodyweight', 'lb') ?? '', / RM$/, 'a rep max has no weight unit');
});

test('the previous session’s date is a day and a month, from every shape the app stores', () => {
  const day = formatDateDisplay('2026-11-23', 'short');
  assert.match(day, /^23 Nov/);
  for (const lastDate of ['2026-11-23', '2026/11/23']) {
    const shown = card(lift({ lastDate }));
    assert.match(shown, new RegExp(`Previous session - ${day}`));
    assert.doesNotMatch(shown, /2026/);
  }
});

test('where the runtime cannot format a date, the card still reads a day and a month', () => {
  const original = Date.prototype.toLocaleDateString;
  try {
    // What the phone's runtime handed back: the digits, or nothing it could use.
    Date.prototype.toLocaleDateString = () => '2026-11-23';
    assert.equal(formatDateDisplay('2026-11-23', 'short'), '23 Nov');
    assert.match(card(lift({})), /Previous session - 23 Nov/);
    Date.prototype.toLocaleDateString = () => {
      throw new RangeError('Incorrect locale information provided');
    };
    assert.equal(formatDateDisplay('2026/11/23', 'short'), '23 Nov');
    assert.equal(formatDateDisplay('2026-09-15', 'long'), 'Tuesday 15 September');
    assert.equal(formatDateDisplay('2026-09-15', 'weekday-date'), 'Tue, 15 Sep');
  } finally {
    Date.prototype.toLocaleDateString = original;
  }
});
