import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fmtKg, setChange } from '../src/features/admin/data/unit-fix-text.ts';

test('the unit-fix preview writes kg with a space (#4562)', () => {
  assert.equal(fmtKg(80), '80 kg');
  assert.equal(fmtKg(71.25), '71.25 kg');
  assert.equal(fmtKg(0), '0 kg');
  assert.equal(fmtKg(-0.001), '0 kg');
  assert.equal(fmtKg(null), '—');
  assert.equal(fmtKg(NaN), '—');
  assert.equal(setChange({ oldWeightKg: 80, newWeightKg: 36.29, reps: 5 }), '80→36.29 kg×5');
});

test('a bare weight keeps the unit for the figure that follows it', () => {
  assert.equal(fmtKg(80, { unit: false }), '80');
  assert.equal(fmtKg(null, { unit: false }), '—');
});
