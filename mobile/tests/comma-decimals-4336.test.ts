import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clinicalPayload } from '../src/features/health/data/clinical';
import { waterEntry } from '../src/features/health/data/water-entry';
import { targetsPayload } from '../src/features/nutrition/data/targets-payload';
import { numberFromTyped } from '../src/shared/decimal-input';

// #4336: a comma was refused ("Enter a valid number.") or read as 1 in some fields and accepted in others.
test('water accepts a comma and keeps its limits', () => {
  assert.deepEqual(waterEntry('250,4'), { ml: 250, error: null });
  assert.equal(waterEntry('abc').error, 'Enter a number');
  assert.match(waterEntry('0').error ?? '', /between 1 and/);
});

test('targets read a comma and clear a blank', () => {
  assert.deepEqual(targetsPayload({ calories: '2100,5', proteinG: '' }), {
    calories: 2100.5,
    proteinG: null,
  });
});

test('a clinical number takes a comma; junk still fails validation', () => {
  const ok = clinicalPayload('rmr', { measuredOn: '2026-01-02', rmrKcal: '1500', ffmKgAtTest: '55,5' });
  assert.equal((ok as { ffmKgAtTest?: number }).ffmKgAtTest, 55.5);
  assert.throws(() =>
    clinicalPayload('rmr', { measuredOn: '2026-01-02', rmrKcal: '1500', ffmKgAtTest: '5x' }),
  );
});

test('an empty save-time field keeps reading 0, a bad one NaN', () => {
  assert.equal(numberFromTyped(''), 0);
  assert.equal(numberFromTyped('1,5'), 1.5);
  assert.ok(Number.isNaN(numberFromTyped('1.')));
});
