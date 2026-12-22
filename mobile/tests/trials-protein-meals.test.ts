import assert from 'node:assert/strict';
import test from 'node:test';
import {
  parseThreshold,
  proteinView,
  reachedText,
  weekDates,
  type DayLogs,
  type MealSlot,
} from '../src/features/trials/data/protein-meals.ts';

const slots: MealSlot[] = [
  { id: 'lunch', name: 'Lunch', sortOrder: 2 },
  { id: 'breakfast', name: 'Breakfast', sortOrder: 1 },
  { id: 'dinner', name: 'Dinner', sortOrder: 3 },
];
const TODAY = '2026-12-12';
const log = (mealTypeId: string, proteinG: number) => ({ mealTypeId, proteinG });

test('the week is the last seven local days, today last, across a month end', () => {
  assert.deepEqual(weekDates(TODAY), ['2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12']);
  assert.equal(weekDates('2027-01-02')[0], '2026-12-27');
});

test('a threshold is a whole number of grams from 1 to 200', () => {
  assert.equal(parseThreshold('30'), 30);
  assert.equal(parseThreshold('27,6'), 28);
  for (const bad of ['', '0', '201', 'x', '-3', '0x10', '1,000', '1e1']) assert.equal(parseThreshold(bad), null, bad);
});

test('protein is summed per meal slot in the person’s order, today and as a weekly average', () => {
  const days: DayLogs[] = weekDates(TODAY).map((date) => ({ date, logs: [] }));
  days[6].logs = [log('breakfast', 20), log('breakfast', 12), log('lunch', 40), log('removed-type', 99)];
  days[5].logs = [log('breakfast', 28), log('dinner', 50)];
  const view = proteinView(slots, days, TODAY, 30);
  assert.deepEqual(view.today.map((r) => [r.name, r.grams]), [['Breakfast', 32], ['Lunch', 40]]);
  assert.deepEqual(view.week.map((r) => [r.name, r.grams, r.days]), [['Breakfast', 30, 2], ['Lunch', 40, 1], ['Dinner', 50, 1]]);
  assert.deepEqual(view.todayReached, { reached: 2, meals: 2 });
  // Breakfast 32 (yes), breakfast 28 (no), lunch 40 (yes), dinner 50 (yes): 3 of 4.
  assert.deepEqual(view.weekReached, { reached: 3, meals: 4 });
  assert.equal(reachedText(view.weekReached, 30), '3 of 4 meals reached 30 g');
  assert.equal(view.missingDays, 0);
});

test('a meal at exactly the threshold counts as reaching it', () => {
  const view = proteinView(slots, [{ date: TODAY, logs: [log('lunch', 30)] }], TODAY, 30);
  assert.deepEqual(view.todayReached, { reached: 1, meals: 1 });
});

test('with no threshold set there is no count, and no default is invented', () => {
  const view = proteinView(slots, [{ date: TODAY, logs: [log('lunch', 30)] }], TODAY, null);
  assert.equal(view.todayReached, null);
  assert.equal(view.weekReached, null);
  assert.equal(reachedText(view.todayReached, null), null);
});

test('a day that failed to read is not read as an empty day', () => {
  const days: DayLogs[] = [
    { date: '2026-12-11', logs: null },
    { date: TODAY, logs: [log('breakfast', 25)] },
  ];
  const view = proteinView(slots, days, TODAY, 30);
  assert.equal(view.missingDays, 1);
  assert.equal(view.week[0].days, 1);
  assert.equal(reachedText({ reached: 0, meals: 0 }, 30), 'No meals logged.');
});

test('a threshold reads a leading point and a comma like the rest of the app', () => {
  assert.equal(parseThreshold('.4'), null); // rounds to 0, below the 1 g minimum
  assert.equal(parseThreshold('.75'), 1);
  assert.equal(parseThreshold('200.4'), 200); // rounds into range
  assert.equal(parseThreshold('200.5'), null); // rounds to 201
  assert.equal(parseThreshold('1.5'), 2);
  assert.equal(parseThreshold('102,5'), 103);
  assert.equal(parseThreshold('27.55'), 28);
  assert.equal(parseThreshold('-30'), null);
});

test('a meal that reached the amount says so in words, not only by colour (#4713)', async () => {
  const { mealRowText, reachedAmount } = await import('../src/features/trials/data/protein-meals.ts');
  assert.equal(mealRowText({ grams: 32 }, 30), '32 g · reached');
  assert.equal(mealRowText({ grams: 30 }, 30), '30 g · reached');
  assert.equal(mealRowText({ grams: 25 }, 30), '25 g');
  assert.equal(mealRowText({ grams: 25, days: 1 }, 20), '25 g · 1 day · reached');
  assert.equal(mealRowText({ grams: 25, days: 3 }, null), '25 g · 3 days');
  assert.equal(reachedAmount(99, null), false);
});
