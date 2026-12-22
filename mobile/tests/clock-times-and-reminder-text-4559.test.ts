import { test } from 'node:test';
import assert from 'node:assert/strict';
import { joinParts, mealTimeText } from '../src/features/meal-plans/data/meal-line';
import { reminderSubtitle } from '../src/features/platform/data/reminder-text';

test('#4559: a meal time reads in the 12-hour form', () => {
  assert.equal(mealTimeText('07:30'), '7:30 am');
  assert.equal(mealTimeText('13:05'), '1:05 pm');
  assert.equal(mealTimeText('00:00'), '12:00 am');
  assert.equal(mealTimeText(null), '');
  assert.equal(mealTimeText(undefined), '');
  assert.equal(mealTimeText(''), '');
  // An hour or a minute out of range is not a time: nothing is printed, never an invented one.
  assert.equal(mealTimeText('25:61'), '');
  assert.equal(mealTimeText('24:00'), '');
  assert.equal(mealTimeText('23:59'), '11:59 pm');
});

test('#4559: a missing time leaves no separator', () => {
  assert.equal(joinParts([mealTimeText('07:30'), '700 kcal']), '7:30 am · 700 kcal');
  assert.equal(joinParts([mealTimeText(null), '700 kcal']), '700 kcal');
  assert.equal(joinParts([mealTimeText(null), null]), '');
});

test('#4559: every reminder list names its days the same way', () => {
  assert.equal(reminderSubtitle({ time: '07:30', days: [0, 1, 2, 3, 4, 5, 6], enabled: true }), '7:30 am · Every day');
  assert.equal(reminderSubtitle({ time: '18:00', days: [1, 3], enabled: false }), '6:00 pm · Mon, Wed · Off');
});
