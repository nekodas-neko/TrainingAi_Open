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
