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
