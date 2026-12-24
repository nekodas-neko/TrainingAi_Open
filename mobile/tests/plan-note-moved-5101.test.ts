// #5101: when a check-in hold or "lighter"/"heavier next time" has moved a lift's weight since the plan
// wrote its note, the note says which. Read from the phone's own copy, so it holds offline. Made-up numbers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planStartModel, type PlanStartInput } from '../src/features/workouts/data/plan-start.ts';
import { periodizationSchema } from '../src/features/workouts/data/models.ts';
import type { ExercisePreview } from '../src/features/workouts/catalog.ts';

const CUT = '−4% load — RPE ran high while your 1RM slipped';
const loadCut = { from: 72.5, to: 70 };

/** The note on the lift's plan row, from a server response saved on the phone and read back. */
function noteOf(row: object, extra: { checkinHold?: object } = {}, unit: 'kg' | 'lb' = 'kg', pct = 70) {
  const response = {
    state: {
      phase: 'accumulation', prescriptionStatus: 'auto_applied',
      prescription: {
        phase: 'accumulation', phaseAction: 'stay', reasoning: 'Steady week.', deload: false, estimatedSessionDurationMin: 50,
        exercises: [{ sessionExerciseId: 'a', name: 'Lift a', sets: 3, reps: 6, pct, restSec: 90, ...row }],
        ...extra,
      },
    },
  };
  const saved = JSON.stringify(periodizationSchema.parse(response));
  const prescription = periodizationSchema.parse(JSON.parse(saved)).state!.prescription!;
  const lift: ExercisePreview = {
    id: 'a', name: 'Lift a', muscles: ['quadriceps'],
    sets: [1, 2, 3].map((number) => ({ number, reps: 6, percent: pct, restSeconds: 90 })),
    setCount: 3, style: null, instructions: null, exerciseType: 'weighted', deloaded: false, lastWeights: [],
    equipment: ['barbell'], estimated1rm: 100, target80: null, latestWeight: null, lastSetMode: null,
  };
  const input: PlanStartInput = {
    aiDynamic: true, sessionId: 's1', sessionName: 'Lower', isBaseline: false, exercises: [lift], asSent: [lift],
    durationMinutes: 50, phaseDetail: 'Accumulation · Session 3', preparing: false, prescription,
    prescriptionStatus: 'auto_applied', deloadChosen: false, active: null, units: { a: unit }, previousTops: {},
  };
  return planStartModel(input)!.rows[0]!.note;
}

const held = (pct: number, heldPct: number) => ({ checkinHold: { weekStart: '2026-11-23', rows: { a: { pct, heldPct } } } });

test('a lift the check-in holds says so, over the plan note or with none', () => {
  assert.equal(noteOf({ autoregNote: CUT, loadCut }, held(75, 60), 'kg', 60), 'Held, last session felt heavy');
  assert.equal(noteOf({}, held(75, 60), 'lb', 60), 'Held, last session felt heavy');
});

test('lighter and heavier next time say so, and a "Trained recently" line stays', () => {
  const step = (loadStep: string) => ({ liftPreference: { loadStep } });
  assert.equal(noteOf({ autoregNote: CUT, loadCut, ...step('heavier') }), 'Heavier, as you asked');
  assert.equal(noteOf({ autoregNote: CUT, loadCut, ...step('lighter') }, {}, 'lb'), 'Lighter, as you asked');
  assert.equal(
    noteOf({ autoregNote: `${CUT} · Trained recently — quads, normal load`, ...step('heavier') }),
    'Heavier, as you asked · Trained recently — quads, normal load',
  );
});

test('the plan note is back once the weight is the planned one', () => {
  assert.equal(noteOf({ autoregNote: CUT, loadCut }), CUT);
  // A record of a hold that no longer sets this weight.
  assert.equal(noteOf({ autoregNote: CUT, loadCut }, held(75, 60)), CUT);
  // Held onto the bar it already had: nothing moved.
  assert.equal(noteOf({ autoregNote: CUT, loadCut }, held(70, 70)), CUT);
});

test('a lift capped by a held main lift keeps its note', () => {
  const capped = { checkinHold: { weekStart: '2026-11-23', rows: {}, capped: { a: { pct: 75, heldPct: 60, by: 'p' } } } };
  assert.equal(noteOf({ autoregNote: CUT, loadCut }, capped, 'kg', 60), CUT);
});
