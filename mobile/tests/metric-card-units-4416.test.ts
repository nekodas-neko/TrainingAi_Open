import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { formatWaterMl } from '@trainingai/shared/format/number';
import { metricValue } from '../src/features/health/data/models.ts';
import { mlToLitres } from '../src/features/health/data/body-view.ts';
import { metricCardValue, NOT_RECORDED } from '../src/shared/ui/metric-card-value.ts';

// #4416 item 5: no "— km", Steps says steps, Distance opens, water is one unit.

test('an empty reading says "Not recorded" with no unit after it', () => {
  assert.deepEqual(metricCardValue(metricValue(null, '', 1), 'km'), {
    text: NOT_RECORDED,
    unit: undefined,
    empty: true,
  });
  assert.equal(metricCardValue(null, 'steps').unit, undefined);
  assert.equal(metricCardValue(formatWaterMl(null), 'ml').text, 'Not recorded');
  assert.equal(NOT_RECORDED, 'Not recorded');
});

test('a real reading keeps its text and unit', () => {
  assert.deepEqual(metricCardValue(metricValue(3.4, '', 1), 'km'), {
    text: '3.4',
    unit: 'km',
    empty: false,
  });
  assert.equal(metricCardValue('0', 'steps').empty, false);
});

test('water is litres on the chart, as the tile prints from 1 L', () => {
  assert.equal(mlToLitres(null), null);
  assert.equal(mlToLitres(1800), 1.8);
  assert.equal(formatWaterMl(1800), '1.8 L');
});

test('Steps has a unit and Distance opens what Steps opens', () => {
  const src = readFileSync(
    new URL('../src/features/health/components/BodyPanel.tsx', import.meta.url),
    'utf8',
  );
  assert.match(src, /title="Steps"[\s\S]*?unit="steps"/);
  const distance = src.slice(src.indexOf('title="Distance"'));
  assert.match(distance.slice(0, distance.indexOf('/>')), /onOpen=\{\(\) => setMetric\('steps'\)\}/);
});

test('the Water chart caption says L, not ml', () => {
  const src = readFileSync(
    new URL('../src/features/health/components/BodyActivityCards.tsx', import.meta.url),
    'utf8',
  );
  assert.match(src, /key: 'waterMl',[\s\S]*?caption: 'L'/);
});
