import { test } from 'node:test';
import assert from 'node:assert/strict';
import { feedText } from '../src/features/social/data/models';

const pr = (weightKg?: number) =>
  feedText({ type: 'pr', payload: { exerciseName: 'Bench press', weightKg } } as never);

test('#4559: a friend’s PR keeps its tenths and hundredths', () => {
  assert.equal(pr(82.5), 'Hit a new PR on Bench press — 82.5 kg');
  assert.equal(pr(61.25), 'Hit a new PR on Bench press — 61.25 kg');
  assert.equal(pr(100), 'Hit a new PR on Bench press — 100 kg');
});

test('#4559: a zero load and a missing one', () => {
  assert.equal(pr(0), 'Hit a new PR on Bench press — 0 kg');
  assert.equal(pr(undefined), 'Hit a new PR on Bench press');
});
