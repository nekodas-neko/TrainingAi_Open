import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDecimalInput } from '../src/shared/decimal-input';

test('a comma or a point reads as the same decimal', () => {
  assert.equal(parseDecimalInput('72,5'), 72.5);
  assert.equal(parseDecimalInput('72.5'), 72.5);
  assert.equal(parseDecimalInput(' 3 '), 3);
  assert.equal(parseDecimalInput('.5'), 0.5);
  assert.equal(parseDecimalInput('0'), 0);
});

test('anything that is not a finished number is null', () => {
  for (const raw of ['', ' ', '0.', '1,', 'abc', '1.2.3', '1,2,3', '-', '1e3', 'Infinity', '0x10'])
    assert.equal(parseDecimalInput(raw), null, JSON.stringify(raw));
});

test('exponent notation is refused: no field here takes a scientific number', () => {
  assert.equal(parseDecimalInput('1e3'), null);
});

import { typedTextStands } from '../src/shared/decimal-input';

test('typed text stands while the number is what it produced, and never reads NaN', () => {
  assert.equal(typedTextStands(null, 5), false);
  // "1." has not produced a number yet: the old Number("1.") dropped the point.
  assert.equal(typedTextStands({ text: '1.', parsed: null, before: 5 }, 5), true);
  assert.equal(typedTextStands({ text: '', parsed: null, before: 5 }, NaN), true);
  assert.equal(typedTextStands({ text: '1,5', parsed: 1.5, before: 5 }, 1.5), true);
  // a +/- press moved the number: show it, not the old text
  assert.equal(typedTextStands({ text: '1,5', parsed: 1.5, before: 5 }, 6.5), false);
});

import { waterEntry } from '../src/features/health/data/water-entry';
import { metricAmount } from '../src/features/health/data/metric-amount';
import { numberFromTyped } from '../src/shared/decimal-input';

test('a comma plus exactly three digits is ambiguous and refused, not read as a decimal', () => {
  for (const raw of ['1,500', '1,234', '0,125', '12,000']) {
    assert.equal(parseDecimalInput(raw), null, raw);
  }
  assert.equal(parseDecimalInput('72,5'), 72.5);
  assert.equal(parseDecimalInput('1,25'), 1.25);
  assert.equal(parseDecimalInput('0,5'), 0.5);
});

test('callers refuse the ambiguous comma instead of storing a wrong figure', () => {
  assert.deepEqual(waterEntry('1,500'), { ml: null, error: 'Enter a number' });
  assert.throws(() => metricAmount('12,000'), /Enter a valid number/);
  assert.equal(metricAmount('72,5'), 72.5);
  assert.ok(Number.isNaN(numberFromTyped('1,500')));
});
