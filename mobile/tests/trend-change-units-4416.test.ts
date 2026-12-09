import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { weekOverWeekChange } from '@trainingai/shared/health/trend-delta';
import { TREND_CHANGE_FORMAT } from '../src/features/health/data/body-view.ts';

// #4416 item 2: each "vs last week" line on the Body panel has its unit, and the small-number
// metrics keep a decimal.

const week = (v: number) => Array<number>(7).fill(v);

test('a 0.4 g/kg protein drop reads as a drop, with its unit', () => {
  const change = weekOverWeekChange([...week(1.5), 1.1], TREND_CHANGE_FORMAT.proteinPerKg);
  assert.equal(change?.text, '▼ 0.4 g/kg vs last week');
});

test('ring wear hours keep a decimal and say h', () => {
  const change = weekOverWeekChange([...week(20), 20.6], TREND_CHANGE_FORMAT.wornHours);
  assert.equal(change?.text, '▲ 0.6 h vs last week');
});

test('steps and water say what the number counts', () => {
  assert.equal(
    weekOverWeekChange([...week(9000), 8500], TREND_CHANGE_FORMAT.steps)?.text,
    '▼ 500 steps vs last week',
  );
  assert.equal(
    weekOverWeekChange([...week(2000), 1999 - 1000], TREND_CHANGE_FORMAT.waterMl)?.text,
    '▼ 1001 ml vs last week',
  );
});

test('the cards pass the format to every native caller', () => {
  const src = readFileSync(
    new URL('../src/features/health/components/BodyActivityCards.tsx', import.meta.url),
    'utf8',
  );
  assert.match(src, /\.\.\.TREND_CHANGE_FORMAT\[def\.key\]/);
  assert.match(src, /\.\.\.TREND_CHANGE_FORMAT\.wornHours/);
});
