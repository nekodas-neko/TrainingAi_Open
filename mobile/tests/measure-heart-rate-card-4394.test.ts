// #4394 row 8: one card for today's heart rate; its empty state says where readings come from.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path: string) => readFileSync(new URL(`../src/features/health/components/${path}`, import.meta.url), 'utf8');

test('the "Measure heart rate" card is gone and the day card carries the sentence', () => {
  const body = read('BodyPanel.tsx');
  assert.doesNotMatch(body, /Measure heart rate|measure heart rate live/);
  assert.match(body, /"No heart rate recorded yet today\. Readings come from your ring, strap or Health Connect\. You can't take one from this screen\."/);
  // A chest strap does give a live reading during a workout, so nothing may say the app cannot.
  assert.doesNotMatch(body, /cannot take one/);
  assert.match(body, /<HrDayCard emptyText=\{NO_HEART_RATE_TODAY\} \/>/);
  assert.match(read('HrDayCard.tsx'), /emptyText \?\? noHrDataCopy\(null, 'day'\)/);
});
