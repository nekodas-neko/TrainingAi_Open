import assert from 'node:assert/strict';
import { test } from 'node:test';
import { targetsForRunType } from '@trainingai/shared/running/hr-targets';
import type { FitnessSnapshot } from '@trainingai/shared/running/types';
import { runCardFitness } from '../src/features/activities/data/run-card-fitness.ts';
import { runningPlanSpec } from '../src/features/activities/data/models.ts';

// #4592. The swipe cards and the detail card showed two bpm ranges for one run, because the cards read
// the snapshot stored on the plan the day it was created and the detail card the one the server worked
// out when the screen opened. Made-up numbers.
const snapshot = (maxHr: number, restingHr: number): FitnessSnapshot => ({
  maxHr, restingHr, vo2max: null, thresholdHr: null, weeklyBaseMinutes: 60, source: 'age-estimate',
});
const stored = snapshot(172, 62);
const current = snapshot(203, 55);
const payload = (extra: object = {}) => ({
  plan: { id: 'p', frameworkKey: 'polarized-80-20', fitnessSnapshot: stored },
  fitness: current,
  prescription: { type: 'easy', durationMin: 30, rationale: 'x', targets: targetsForRunType('easy', current) },
  ...extra,
});
const parse = (body: unknown) => runningPlanSpec('2026-12-12').schema.parse(body);

test('the swipe card for the prescribed type shows exactly the detail card\'s range', () => {
  const data = parse(payload());
  const fitness = runCardFitness(data)!;
  assert.deepEqual(targetsForRunType('easy', fitness), data.prescription!.targets);
  const old = targetsForRunType('easy', stored);
  assert.notDeepEqual(old, data.prescription!.targets, 'the stored snapshot would have shown another range');
});
test('an older server sends no fitness: the plan\'s own snapshot stands in, as before', () => {
  const body = payload();
  delete (body as { fitness?: unknown }).fitness;
  assert.deepEqual(runCardFitness(parse(body)), stored);
});
test('a snapshot that does not read is ignored rather than failing the screen', () => {
  const data = parse(payload({ fitness: { maxHr: 'high' } }));
  assert.deepEqual(runCardFitness(data), stored);
});
test('no plan and no fitness: no targets', () => {
  assert.equal(runCardFitness(null), null);
  assert.equal(runCardFitness({ plan: null }), null);
});
