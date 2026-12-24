import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { formatWaterMl } from '@trainingai/shared/format/number';
import { metricValue } from '../src/features/health/data/models.ts';
import { mlToLitres } from '../src/features/health/data/body-view.ts';
import { metricCardValue, NOT_RECORDED } from '../src/shared/ui/metric-card-value.ts';

// #4416 item 5: no "— km", Steps says steps, Distance opens, water is one unit.

test('an empty reading says "Not recorded" with no unit after it', () => {
  assert.deepEqual(metricCardValue(metricValue(null, '', 1), 'km', true), {
    text: NOT_RECORDED,
    unit: undefined,
    empty: true,
  });
  assert.equal(metricCardValue(null, 'steps', true).unit, undefined);
  assert.equal(metricCardValue(formatWaterMl(null), 'ml', true).text, 'Not recorded');
  assert.equal(NOT_RECORDED, 'Not recorded');
});

test('a real reading keeps its text and unit', () => {
  assert.deepEqual(metricCardValue(metricValue(3.4, '', 1), 'km', true), {
    text: '3.4',
    unit: 'km',
    empty: false,
  });
  assert.equal(metricCardValue('0', 'steps', true).empty, false);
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
  const cards = readFileSync(
    new URL('../src/features/health/components/BodyActivityCards.tsx', import.meta.url),
    'utf8',
  );
  assert.match(cards, /value=\{steps\}[\s\S]*?unit="steps today"/);
  const distance = src.slice(src.indexOf('title="Distance"'));
  assert.match(distance.slice(0, distance.indexOf('/>')), /onOpen=\{openSteps\}/);
});

test('the Water chart caption says L, not ml', () => {
  const src = readFileSync(
    new URL('../src/features/health/components/BodyActivityCards.tsx', import.meta.url),
    'utf8',
  );
  assert.match(src, /key: 'waterMl',[^}]*caption: 'L'/);
});

test('until the read has answered, an empty value keeps the dash and its unit, as on main', () => {
  assert.deepEqual(metricCardValue(metricValue(null, '', 1), 'km'), {
    text: '—',
    unit: 'km',
    empty: false,
  });
  assert.deepEqual(metricCardValue(null, 'steps'), { text: '—', unit: 'steps', empty: false });
  assert.deepEqual(metricCardValue(undefined, undefined, false).text, '—');
  assert.equal(metricCardValue('1,200', 'steps').text, '1,200');
});

test('only the Body Steps, Distance and Water tiles say the read has answered', () => {
  const read = (file: string) =>
    readFileSync(new URL(`../src/features/health/components/${file}`, import.meta.url), 'utf8');
  const panel = read('BodyPanel.tsx');
  const tile = (title: string) => {
    const from = panel.indexOf(`title="${title}"`);
    return panel.slice(from, panel.indexOf('/>', from));
  };
  assert.match(panel.slice(panel.indexOf('<StepsCard')), /answered=\{body !== null\}/);
  assert.match(tile('Distance'), /answered=\{body !== null\}/);
  assert.match(panel.slice(panel.indexOf('<WaterCard')), /answered=\{body !== null\}/);
  assert.match(read('BodyActivityCards.tsx'), /answered=\{answered\}/);
  // Home widgets and the other cards stay on the dash.
  assert.doesNotMatch(read('../../home/components/HomeWidgets.tsx'), /answered=/);
  assert.match(
    readFileSync(new URL('../src/shared/ui/MetricCard.tsx', import.meta.url), 'utf8'),
    /answered = false/,
  );
});

test('Distance opens the Steps history and its label says so', () => {
  const panel = readFileSync(
    new URL('../src/features/health/components/BodyPanel.tsx', import.meta.url),
    'utf8',
  );
  const distance = panel.slice(panel.indexOf('title="Distance"'));
  assert.match(distance.slice(0, distance.indexOf('/>')), /openLabel="View steps history"/);
  const card = readFileSync(
    new URL('../src/features/health/components/HealthMetricCard.tsx', import.meta.url),
    'utf8',
  );
  assert.match(card, /openLabel=\{openLabel\}/);
});
