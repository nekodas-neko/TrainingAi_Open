// #4277: a plan row never shows an arrow beside a note that says nothing changed. The arrow is this
// lift's planned load against the last logged one; the "felt easier" note is about an answer the rule
// did not act on. Beside an arrow the note says the answer is not what moved the load.
import assert from 'node:assert/strict';
import test from 'node:test';
import { planStartModel, type PlanStartInput } from '../src/features/workouts/data/plan-start.ts';
import type { ExercisePreview } from '../src/features/workouts/catalog.ts';

const lift = (id: string): ExercisePreview => ({
  id,
  name: `Lift ${id}`,
  muscles: ['quadriceps'],
  sets: [1, 2, 3].map((number) => ({ number, reps: 10, percent: 70, restSeconds: 90 })),
  setCount: 3,
  style: null,
  instructions: null,
  exerciseType: 'weighted',
  deloaded: false,
  lastWeights: [],
  equipment: [],
  estimated1rm: 60,
  target80: null,
  latestWeight: null,
  lastSetMode: null,
});

const UNACTED =
  "You said it felt easier. The app could not compare your reps with the plan, so your answer doesn't change the plan.";

function input(note: string, previousTop: number): PlanStartInput {
  const exercises = [lift('a')];
  return {
    aiDynamic: true,
    sessionId: 's1',
    sessionName: 'Lower',
    isBaseline: false,
    exercises,
    asSent: exercises,
    durationMinutes: 50,
    phaseDetail: 'Accumulation · Session 3',
    preparing: false,
    prescription: {
      phase: 'accumulation',
      phaseAction: 'stay',
      reasoning: 'Steady week.',
      deload: false,
      estimatedSessionDurationMin: 50,
      exercises: [{ sessionExerciseId: 'a', autoregNote: note }],
    },
    prescriptionStatus: 'auto_applied',
    deloadChosen: false,
    active: null,
    units: {},
    previousTops: { a: previousTop },
  };
}

test('a lower load beside "your answer doesn\'t change the plan" says what the arrow is not from', () => {
  const row = planStartModel(input(UNACTED, 1000))!.rows[0]!;
  assert.equal(row.change?.direction, 'down');
  assert.doesNotMatch(row.note ?? '', /doesn't change the plan/);
  assert.match(row.note ?? '', /^You said it felt easier\./);
  assert.match(row.note ?? '', /your answer is not what made this load lower than last time/);
  assert.match(row.note ?? '', /rounding|phase|injury/);
});

test('a higher load beside the same note says higher', () => {
  const row = planStartModel(input(UNACTED, 1))!.rows[0]!;
  assert.equal(row.change?.direction, 'up');
  assert.match(row.note ?? '', /made this load higher than last time/);
});

test('with no arrow the note is unchanged, and a rule\'s own note is never reworded', () => {
  assert.equal(planStartModel(input(UNACTED, 0))!.rows[0]!.note, UNACTED);
  const own = '+1 rep — it felt easy and you hit every rep';
  assert.equal(planStartModel(input(own, 1000))!.rows[0]!.note, own);
});

test("the arrow's reason lists last time's logged load as a source, not a closed list", () => {
  const row = planStartModel(input(UNACTED, 1000))!.rows[0]!;
  assert.match(row.note ?? '', /last time's logged load/);
});

test('a dismissed plan drives no load, so its per-lift note is not shown (not just a pending one)', () => {
  const base = input(UNACTED, 0);
  const row = planStartModel({ ...base, prescriptionStatus: 'dismissed' })!.rows[0]!;
  assert.equal(row.note, null);
});
