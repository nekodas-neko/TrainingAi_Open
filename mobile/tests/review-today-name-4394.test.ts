// #4394 row 9: "End of day" is "Review today", on the button, the sheet's title and the alert.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { reviewName } from '../src/features/nutrition/data/day-digest.ts';
import { planDailyReminders } from '../src/features/platform/data/daily-reminders.ts';

const read = (path: string) => readFileSync(new URL(`../src/features/${path}`, import.meta.url), 'utf8');

test('today is "Review today"; a past day is not called today', () => {
  assert.equal(reviewName('2026-12-12', '2026-12-12'), 'Review today');
  assert.equal(reviewName('2026-12-11', '2026-12-12'), 'Review this day');
});

test('the button and the sheet title take that name, and the old one is shown nowhere', () => {
  const screen = read('nutrition/screens/NutritionScreen.tsx');
  const sheet = read('nutrition/components/EndOfDaySheet.tsx');
  assert.match(screen, /title=\{reviewName\(date, n\.today\)\}/);
  assert.match(sheet, /title=\{`\$\{reviewName\(date, n\.today\)\} · \$\{STEP_TITLES\[step\]\}`\}/);
  assert.doesNotMatch(screen + sheet, /title=(\{`)?"?End of day/);
});

test('the wind-down alert asks for today’s review, not an "end-of-day" one', () => {
  const alerts = planDailyReminders('u1', {
    today: '2026-12-12', tz: 'Australia/Brisbane', supplements: [], mealTypes: [], loggedMealTypeIds: [],
    estimateMealTypeIds: [], bedtime: null, mealReminders: false, dayReviewReminders: true,
  });
  const bodies = alerts.filter((alert) => alert.id.includes(':day-review:')).map((alert) => alert.body);
  assert.deepEqual(bodies, ['Begin your wind-down and review today.', 'Begin your wind-down and review today.']);
});
