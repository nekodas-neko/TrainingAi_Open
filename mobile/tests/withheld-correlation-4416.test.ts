import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { correlationSpec, sleepCorrelationSpec } from '../src/features/health/data/models.ts';
import { isWithheld } from '../src/features/health/progressPresentation.ts';

// #4416 item 1: a correlation the server withheld shows its sentence and no chart.

const buckets = [
  { label: '7–8h', avgPctChange: 1.5, count: 5 },
  { label: '8h+', avgPctChange: 3.2, count: 5 },
];

test('the sleep schema keeps `withheld` instead of dropping it', () => {
  const parsed = sleepCorrelationSpec.schema.parse({
    insight: 'Only 10 paired days so far.',
    hasSufficientData: true,
    withheld: 'sample',
    buckets,
  });
  assert.equal(isWithheld(parsed), true);
});

test('the Trends schema keeps `withheld`, whatever its reason', () => {
  const schema = correlationSpec('hrv-volume').schema;
  for (const reason of ['sample', 'effect', 'some-future-reason']) {
    const parsed = schema.parse({
      insight: 'x',
      hasSufficientData: true,
      withheld: reason,
      buckets: [{ label: 'a', avg: 1, count: 6 }],
    });
    assert.equal(isWithheld(parsed), true, reason);
  }
});

test('an absent, null or empty `withheld` does not withhold', () => {
  assert.equal(isWithheld(null), false);
  assert.equal(isWithheld({}), false);
  assert.equal(isWithheld({ withheld: null }), false);
  assert.equal(isWithheld({ withheld: '' }), false);
});

test('both cards read it: no points when withheld, and a scale and a measure when drawn', () => {
  const sleep = readFileSync(
    new URL('../src/features/health/components/RecordedHealthCards.tsx', import.meta.url),
    'utf8',
  );
  assert.match(sleep, /withheld\s*\?\s*undefined/);
  assert.match(sleep, /against your own baseline/);
  assert.match(sleep, /yAxis: true/);
  const progress = readFileSync(
    new URL('../src/features/health/components/ProgressPanel.tsx', import.meta.url),
    'utf8',
  );
  assert.match(progress, /!withheld && \(data\.hasSufficientData/);
});
