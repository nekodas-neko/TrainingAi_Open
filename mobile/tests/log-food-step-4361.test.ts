import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { logDayLabel, logFoodTitle } from '../src/features/nutrition/data/log-food-copy.ts';

// #4361 item 5: the last Log Food step says what it does and which day it logs to, in words.

test('today reads "Today" and a past day reads as a date, never ISO digits', () => {
  assert.equal(logDayLabel('2026-12-09', '2026-12-09'), 'Today');
  const past = logDayLabel('2026-12-07', '2026-12-09');
  assert.match(past, /Dec/);
  assert.doesNotMatch(past, /2026-12-07/);
});

test('the meal step is titled for what it does', () => {
  assert.equal(logFoodTitle('assign'), 'Choose a meal');
  assert.equal(logFoodTitle('review'), 'Review');
  assert.equal(logFoodTitle('capture'), 'Log Food');
});

test('the screen uses them', () => {
  const src = readFileSync(new URL('../src/features/nutrition/components/FoodLogger.tsx', import.meta.url), 'utf8');
  assert.match(src, /logDayLabel\(date, n\.today\)/);
  assert.doesNotMatch(src, /Assign to Meal/);
});
