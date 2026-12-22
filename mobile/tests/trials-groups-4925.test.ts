import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TRIALS, TRIAL_GROUPS } from '../src/features/trials/registry.ts';

// #4925: the hub lists Trials by group, and tags the ones added later.
test('every Trial is in exactly one of the seven groups, and no group is empty', () => {
  assert.deepEqual(TRIAL_GROUPS.map((group) => group.name), ['Lifting and plans', 'Running and cardio', 'Sleep and recovery', 'Food', 'Body and habits', 'Friends', 'Trainers']);
  const ids = new Set<string>(TRIAL_GROUPS.map((group) => group.id));
  for (const trial of TRIALS) assert.ok(ids.has(trial.group), `${trial.id}: ${trial.group}`);
  for (const id of ids) assert.ok(TRIALS.some((trial) => trial.group === id), id);
});

test('every Trial has the date it was added', () => {
  for (const trial of TRIALS) {
    assert.match(trial.added, /^\d{4}-\d{2}-\d{2}$/, trial.id);
    assert.equal(new Date(`${trial.added}T12:00:00Z`).getUTCDate(), Number(trial.added.slice(8)), trial.id);
  }
});
