// #4394 row 3: one card is "Training load" (the ACWR ratio on Body); the kg-per-day card is "Weekly volume".
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

test('the Training tab card is "Weekly volume" in both its states and to a screen reader', () => {
  const panel = read('features/health/components/TrainingPanel.tsx');
  assert.equal((panel.match(/title="Weekly volume"/g) ?? []).length, 2);
  assert.doesNotMatch(panel, /Training load/);
  assert.match(read('features/progress/WeeklyTrainingCard.tsx'), /label="This week's volume"/);
});

test('the ACWR card on Body keeps its name', () => {
  assert.match(read('features/health/components/BodyHeartCards.tsx'), /Training load \(ACWR\)/);
});
