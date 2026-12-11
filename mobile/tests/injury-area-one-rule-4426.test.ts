import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeInjuryArea } from '@trainingai/shared/injury-area';
import { normalizeMuscle } from '@trainingai/shared/muscles';
import { muscleStatusAssignments } from '../src/features/health/components/muscle-status-assignments.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4426: an injury's area is one rule on the phone too. The muscle map and the set screen's injury
// controls both matched an area by their own rule (lower case only; trimmed only).
const recovery = [
  { muscle: 'upper back', hoursAgo: 10 },
  { muscle: 'chest', hoursAgo: 100 },
];

test('the muscle map paints an injury over its muscle whatever the spaces and case', () => {
  for (const stored of ['upper back ', ' Upper  Back', 'UPPER BACK']) {
    const out = muscleStatusAssignments(recovery, [{ muscleName: stored }]);
    assert.deepEqual(
      out.map((a) => `${a.muscle}:${a.role}`),
      ['chest:main', `${normalizeInjuryArea(stored)}:injured`],
      stored,
    );
  }
});

// The map looks a name up as `normalizeMuscle(name)` (trim, lower case, no collapse) in a table whose key is
// "upper back", so what is handed to it must come out as exactly that key (fix round, #4447).
test('the injured assignment still reaches the map\'s "upper back" entry for inner whitespace', () => {
  for (const stored of ['upper  back', 'upper\u00a0back', ' UPPER \t BACK ']) {
    const injured = muscleStatusAssignments(recovery, [{ muscleName: stored }]).find((a) => a.role === 'injured');
    assert.ok(injured, stored);
    assert.equal(normalizeMuscle(injured.muscle), 'upper back', JSON.stringify(stored));
  }
});

test('the muscle map keeps a recovery muscle that no injury names', () => {
  const out = muscleStatusAssignments(recovery, [{ muscleName: 'calves' }]);
  assert.equal(out.length, 3);
  assert.equal(out[0].role, 'secondary');
});

const stubs = here('./injury-controls-stubs.ts');
const file = here('../../src/features/workouts/components/InjuryControls.tsx');
const dom = await loadDom([
  {
    from: file,
    to: stubs,
    specifiers: [
      '@trainingai/shared/workout/injury-substitution',
      '../../../shared/ui',
      '../data/WorkoutDataProvider',
      '../logging/WorkoutJournalProvider',
      '../data/useWorkoutAction',
      './ResourceStatus',
    ],
  },
]);
const { InjuryControls } = await import(file);
const { mock } = (await import(stubs)) as typeof import('./fixtures/injury-controls-stubs.ts');
const { h, act, root, wait } = dom;

const injury = (muscleName: string) => ({
  id: 'i1',
  userId: 'u1',
  muscleName,
  severity: 'mild',
  notes: null,
  startedDate: '2026-11-01',
  resolvedDate: null,
  createdAt: '',
  updatedAt: '',
});
const exercise = {
  id: 'e1',
  name: 'Test row',
  mainMuscles: ['upper back'],
  muscles: ['upper back'],
  secondaryMuscles: [],
};

for (const stored of ['upper  back', ' Upper Back ', 'UPPER back']) {
  test(`the set screen warns for an injury stored as ${JSON.stringify(stored)}`, async () => {
    Object.assign(mock, {
      injuries: { data: [injury(stored)], error: null },
      library: { data: null, error: null, loading: false },
      resourceCalls: [],
      substitutionCalls: 0,
    });
    await act(async () =>
      root.render(h(InjuryControls, { workout: { id: 'w1', runningSet: null }, exercise, onSkip() {} })),
    );
    await act(async () => wait(50));
    assert.match(document.body.textContent ?? '', /Injury: upper back/);
  });
}
