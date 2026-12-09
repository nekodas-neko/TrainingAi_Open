import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// #4361 item 6: the wide stepper draws minus and plus as the same icons the inline one uses.

test('the wide stepper has no text glyph buttons', () => {
  const src = readFileSync(new URL('../src/shared/ui/NumericStepper.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /title="[−+]"/);
  assert.equal((src.match(/icon="minus"/g) ?? []).length, 2);
  assert.equal((src.match(/icon="plus"/g) ?? []).length, 2);
});
