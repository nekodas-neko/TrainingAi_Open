import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// #4416 item 3: Energy balance's Eaten, Burned and Net tiles say kcal.

test('each Energy balance tile passes unit="kcal"', () => {
  const src = readFileSync(
    new URL('../src/features/health/components/BodyActivityCards.tsx', import.meta.url),
    'utf8',
  );
  for (const label of ['Eaten', 'Burned', 'Net']) {
    assert.match(
      src,
      new RegExp(`label="${label}"\\s+unit="kcal"`),
      `${label} tile has no kcal unit`,
    );
  }
});
