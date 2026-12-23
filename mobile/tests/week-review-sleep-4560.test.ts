import assert from 'node:assert/strict';
import test from 'node:test';
import { weekTileFigures } from '../src/features/health/data/week-view.ts';

test('sleep in the week review reads in hours and minutes, the change as their difference', () => {
  const sleep = weekTileFigures('sleepHours', 7.3, 6.9);
  assert.deepEqual([sleep.valueText, sleep.unit, sleep.delta.text], ['7h 18m', '', '↑ 24m on 6h 54m']);
  assert.equal(sleep.delta.cue, 'good');
  // Both weeks round to whole minutes before the difference: 439 and 437.
  assert.equal(weekTileFigures('sleepHours', 7.322, 7.29).delta.text, '↑ 2m on 7h 17m');
  assert.equal(weekTileFigures('sleepHours', 7.322, 7.318).delta.text, 'Level with 7h 19m');
  assert.equal(weekTileFigures('sleepHours', null, 7).valueText, '—');
});

test('high stress is written "min", and the other tiles keep their figures', () => {
  const stress = weekTileFigures('stressHighMinutes', 42, 37);
  assert.deepEqual([stress.valueText, stress.unit, stress.delta.text], ['42', 'min', '↑ 5 min on 37']);
  assert.equal(stress.delta.cue, 'bad');
  assert.equal(weekTileFigures('hrv', 60, 55).delta.text, '↑ 5ms on 55');
});
