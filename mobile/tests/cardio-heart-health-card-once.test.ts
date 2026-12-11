import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RATIONALE, criterionLine } from '@trainingai/shared/running/heart-health-copy';

// The card's text above the progress bar: the rule line, then the rationale. Each state of the
// card says the effort rule once and "any activity counts" once.
const cardText = (target: number | null) => [criterionLine(target), RATIONALE].join(' | ');
const times = (text: string, needle: string) => text.split(needle).length - 1;

test('with a prescribed target the card says "moderate effort" and "counts" once each', () => {
  const text = cardText(9);
  assert.equal(criterionLine(9), '9 min at moderate effort or above');
  assert.equal(times(text, 'moderate effort'), 1, text);
  assert.equal(times(text, 'counts'), 1, text);
});

test('with no minutes prescribed the card says "moderate effort" and "counts" once each', () => {
  const text = cardText(null);
  assert.equal(criterionLine(null), 'Time at moderate effort or above');
  assert.equal(times(text, 'moderate effort'), 1, text);
  assert.equal(times(text, 'counts'), 1, text);
});

test('the card screen no longer draws a separate "any activity counts" line', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/features/activities/screens/CardioScreen.tsx', import.meta.url), 'utf8');
  assert.equal(src.includes('ANY_ACTIVITY_COUNTS'), false);
});
