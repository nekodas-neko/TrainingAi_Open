// #4291: Preview's plan card header says "Accumulation · week 3 of 4" for an ai_dynamic program, the
// words Plan progress uses, from the same program phase view. A program with no week keeps "Session N",
// and a non-AI program keeps "Cycle X/Y". Made-up names and numbers only.
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCatalog } from '../src/features/workouts/catalog.ts';
import { timelineView } from '../src/features/health/data/plan-progress-view.ts';
import { workoutFixture } from './workout-fixture.ts';

function detailFor(phaseStatus: Record<string, unknown>) {
  const f = workoutFixture();
  const all = JSON.parse(JSON.stringify(f.all));
  all.perSession['session-one'].phaseStatus = phaseStatus;
  return buildCatalog(f.meta, f.next, all, f.reader).program!.sessions[0].phaseDetail;
}

const openEnded = { phase: { name: 'Accumulation' }, openEnded: true, phaseSessionNumber: 3, isDeloadActive: false };

// The server half (the same numbers from one program view) is packages/shared/src/ai-periodization/__tests__/plan-card-week-label-4291.test.ts.
test('the card header equals Plan progress for the same week and window', () => {
  const heading = timelineView(
    {
      phases: [],
      currentPhase: 'accumulation',
      phaseStartedAt: '2026-06-01T00:00:00.000+10:00',
      weekNumber: 3,
      trainingWeeksDone: 2,
      windowWeeks: 4,
      overrunWeeks: 0,
      nextPhase: 'intensification',
      nextPhaseDue: '2026-06-29',
    } as never,
    'Australia/Brisbane',
  ).heading;
  assert.equal(heading, 'Accum. · week 3 of 4');
  // Plan progress abbreviates the phase for its narrow strip; the card has room and keeps the full name.
  // The week and window, the part that was counted differently, are the same words.
  const card = detailFor({ ...openEnded, weekNumber: 3, windowWeeks: 4 });
  assert.equal(card, 'Accumulation · week 3 of 4');
  assert.equal(card?.split(' · ')[1], heading.split(' · ')[1]);
});

test('with no program week the card keeps Session N', () => {
  assert.equal(detailFor(openEnded), 'Accumulation · Session 3');
});

test('a non-AI program is unchanged', () => {
  assert.equal(
    detailFor({ phase: { name: 'Build' }, cycleInPhase: 2, totalPhaseCycles: 4, isDeloadActive: false }),
    'Build · Cycle 2/4',
  );
});

test('a deload keeps its own label', () => {
  assert.equal(
    detailFor({ ...openEnded, weekNumber: 1, windowWeeks: 1, isDeloadActive: true, phase: { name: 'Deload', phaseType: 'deload' } }),
    'Deload Week',
  );
});
