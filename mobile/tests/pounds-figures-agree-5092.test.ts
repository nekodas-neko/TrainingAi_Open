// #5092: on a lift logged in pounds, the figures on one screen agree with each other. Made-up numbers.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { createElement, type ReactElement } from 'react';
import { withWeightUnit } from '../src/features/workouts/logging/targets.ts';
import { createWorkout } from '../src/features/workouts/logging/workout.ts';
import { knownLoad } from '../src/features/workouts/status/workout-status.ts';
import { planStartModel, type PlanStartInput } from '../src/features/workouts/data/plan-start.ts';
import { periodizationSchema } from '../src/features/workouts/data/models.ts';
import type { ExercisePreview } from '../src/features/workouts/catalog.ts';
import { loggingFixture, programId } from './logging-fixture.ts';

const at = (path: string) => new URL(path, import.meta.url).href;
const parents = new Set([
  at('../src/features/workouts/components/ExerciseDetails.tsx'),
  at('../src/features/workouts/components/ExerciseReady.tsx'),
]);
const stubs = at('./fixtures/plates-superset-stubs.ts');
registerHooks({
  resolve(specifier, context, next) {
    const local = /^(\.\.\/)+shared\/.*$/.test(specifier) || /^\.\/(ExerciseHeading|WorkoutClocks|InjuryControls|PreviousSession)$/.test(specifier);
    if (context.parentURL && parents.has(context.parentURL) && (local || specifier === 'react-native'))
      return { url: stubs, shortCircuit: true };
    return next(specifier, context);
  },
});
const server = 'react-dom/server';
const { renderToStaticMarkup } = (await import(server)) as { renderToStaticMarkup: (element: ReactElement) => string };
const { ExerciseDetails } = await import('../src/features/workouts/components/ExerciseDetails.tsx');
const { ExerciseReady } = await import('../src/features/workouts/components/ExerciseReady.tsx');
const words = (el: ReactElement) => renderToStaticMarkup(el).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

/** A lift planned at 7.5 kg: set 1 recorded in kg, then the lift switched to pounds. */
function switched() {
  const f = loggingFixture();
  const workout = createWorkout(f.session, programId, null, true, Date.UTC(2026, 10, 23, 2), f.uuid);
  workout.isBaseline = false;
  const first = workout.exercises[0];
  const planned = { ...first.sets[0].planned!, percent: 20, reps: 8 };
  const exercise = withWeightUnit({
    ...first,
    exerciseType: 'weighted' as const,
    equipment: ['dumbbell'],
    estimated1rm: 37.5,
    lastSetMode: 'amrap' as const,
    weightUnit: 'kg' as const,
    sets: [0, 1, 2].map((i) => ({
      ...first.sets[0], id: `55000000-0000-4000-8000-00000000000${i}`, planned,
      plannedWeight: 7.5, weight: '7.5', filledWeight: '7.5', completedAt: i ? null : 1,
    })),
  }, 'lb');
  return { workout: { ...workout, exercises: [exercise, ...workout.exercises.slice(1)] }, exercise };
}

test('Set targets keep the weight the set fields hold after a switch to pounds', () => {
  const { workout, exercise } = switched();
  const text = words(createElement(ExerciseReady, { workout, exercise, set: exercise.sets[1], onSkip() {}, onDetails() {} }));
  assert.match(text, /Set 2 \(20%\) 16\.5 lb/);
  assert.doesNotMatch(text, /17\.5 lb/);
});

test('the notification falls back to the same weight', () => {
  const { exercise } = switched();
  assert.equal(knownLoad(exercise, { ...exercise.sets[1], weight: '' }), '16.5 lb × 8');
  assert.equal(knownLoad(exercise, exercise.sets[1]), '16.5 lb × 8');
});

test('the last set at its planned weight still says what beats the 1RM', () => {
  const { workout, exercise } = switched();
  const text = words(createElement(ExerciseDetails, { workout, exercise, set: exercise.sets[2], onAdjust() {}, onHistory() {}, onCalculator() {} }));
  assert.match(text, /8 reps = maintain 1RM · 9\+ reps = beat it/);
});

const CUT = '−4% load — RPE ran high while your 1RM slipped';
function note(unit: 'kg' | 'lb', row: { autoregNote?: string; cutFromKg?: number }, bar = 60) {
  const lift: ExercisePreview = {
    id: 'a', name: 'Lift a', muscles: ['quadriceps'],
    sets: [1, 2, 3].map((number) => ({ number, reps: 6, percent: 100, restSeconds: 90 })),
    setCount: 3, style: null, instructions: null, exerciseType: 'weighted', deloaded: false, lastWeights: [],
    equipment: ['barbell'], estimated1rm: bar, target80: null, latestWeight: null, lastSetMode: null,
  };
  const input: PlanStartInput = {
    aiDynamic: true, sessionId: 's1', sessionName: 'Lower', isBaseline: false, exercises: [lift], asSent: [lift],
    durationMinutes: 50, phaseDetail: 'Accumulation · Session 3', preparing: false,
    prescription: {
      phase: 'accumulation', phaseAction: 'stay', reasoning: 'Steady week.', deload: false,
      estimatedSessionDurationMin: 50, exercises: [{ sessionExerciseId: 'a', ...row }],
    },
    prescriptionStatus: 'auto_applied', deloadChosen: false, active: null, units: { a: unit }, previousTops: {},
  };
  return planStartModel(input)!.rows[0]!;
}

test('a cut on a pounds lift is the percentage between the two weights shown', () => {
  // 62.5 kg reads as 140 lb and 60 kg as 132.5 lb: 5.4%, where the kilogram bars are 4% apart.
  const row = note('lb', { autoregNote: CUT, cutFromKg: 62.5 });
  assert.match(row.scheme, /132\.5 lb/);
  assert.equal(row.note, '−5.4% load — RPE ran high while your 1RM slipped');
});

test('a kilogram lift, an older plan and any other note are unchanged', () => {
  assert.equal(note('kg', { autoregNote: CUT, cutFromKg: 62.5 }).note, CUT);
  assert.equal(note('lb', { autoregNote: CUT }).note, CUT);
  const other = 'Trained recently: quadriceps';
  assert.equal(note('lb', { autoregNote: other, cutFromKg: 62.5 }).note, other);
});

test('a cut the pound rounding hides is not named, and the rest of the note stays', () => {
  assert.equal(note('lb', { autoregNote: CUT, cutFromKg: 60 }).note, null);
  assert.equal(note('lb', { autoregNote: `${CUT} · Trained recently`, cutFromKg: 60 }).note, 'Trained recently');
});

test('a plan whose starting weight cannot be read keeps its note', () => {
  const read = periodizationSchema.parse({
    state: {
      phase: 'accumulation', prescriptionStatus: 'auto_applied',
      prescription: {
        phase: 'accumulation', phaseAction: 'stay', reasoning: 'Steady week.', deload: false, estimatedSessionDurationMin: 50,
        exercises: [{ sessionExerciseId: 'a', name: 'Lift a', sets: 3, reps: 6, pct: 70, restSec: 90, autoregNote: CUT, cutFromKg: 'x' }],
      },
    },
  });
  const row = read.state?.prescription?.exercises[0];
  assert.equal(row?.autoregNote, CUT);
  assert.equal(row?.cutFromKg, undefined);
});
