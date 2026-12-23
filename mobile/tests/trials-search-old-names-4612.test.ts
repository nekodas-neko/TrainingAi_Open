import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TRIAL_JOINS, TRIALS } from '../src/features/trials/registry.ts';
import { hubItems } from '../src/features/trials/data/hub-list.ts';
import { defaultTrialState } from '../src/features/trials/data/trial-state.ts';

// #4612: the names people knew still find the screen they became.
const found = (query: string, onOnly = false) =>
  hubItems({ state: defaultTrialState(), open: [], query, onOnly, isNew: () => false }).flatMap((item) =>
    item.kind === 'trial' ? [item.trial.id as string] : item.kind === 'moved' ? [item.key] : [],
  );

test('every old name of a joined Trial finds the joined one', () => {
  for (const join of TRIAL_JOINS) {
    assert.ok(TRIALS.some((trial) => trial.id === join.into));
    for (const old of join.from) assert.ok(found(old.name).includes(join.into), old.name);
  }
  assert.ok(found('DOTS').includes('main-lifts'));
});

test('a moved Trial is found by search only, and never among the ones on', () => {
  assert.ok(found('movement balance').includes('moved:movement-balance'));
  assert.ok(found('program sheet').includes('moved:program-sheet'));
  assert.equal(found('').some((id) => id.startsWith('moved:')), false);
  assert.equal(found('movement', true).some((id) => id.startsWith('moved:')), false);
});
