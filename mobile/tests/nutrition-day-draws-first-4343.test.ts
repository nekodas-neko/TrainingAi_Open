import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { nutritionDayReady } from '../src/features/nutrition/data/day-gate.ts';
import {
  adherenceBlockHeight,
  energyDetailHeight,
  loggingProgressHeight,
  WEEKLY_CHART_HEIGHT,
} from '../src/features/nutrition/data/reserved-heights.ts';
import { resourceWaiting, resourceWaitingFor } from '../src/features/workouts/data/resource-wait.ts';

const src = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');
const today = '2026-12-08';
const past = '2026-12-05';

test('a past day with food on the phone draws at once, whatever the server reads are doing', () => {
  assert.equal(nutritionDayReady({ date: past, today, loaded: [], errors: {} }), true);
});
test("today waits only for its supplements, which are the phone's own", () => {
  assert.equal(nutritionDayReady({ date: today, today, loaded: [], errors: {} }), false);
  assert.equal(
    nutritionDayReady({ date: today, today, loaded: ['supplements:' + today], errors: {} }),
    true,
  );
  assert.equal(
    nutritionDayReady({ date: today, today, loaded: [], errors: { ['supplements:' + today]: 'x' } }),
    true,
  );
});
test("the screen's gate no longer reads any of the four server states", () => {
  const screen = src('features/nutrition/screens/NutritionScreen.tsx');
  const gate = screen.slice(screen.indexOf('const contentReady'), screen.indexOf('useEffect(() => {\n    setDate'));
  assert.match(gate, /nutritionDayReady\(/);
  for (const name of ['energy', 'plans', 'weekly', 'adherence']) {
    assert.ok(!new RegExp(`\\b${name}\\b`).test(gate), `${name} still gates the day`);
  }
});

test('a read is waiting only with nothing to show and a request in flight', () => {
  assert.equal(resourceWaiting({ data: null, loading: true }), true);
  // Saved data on a repeat visit: no placeholder, even while it refreshes.
  assert.equal(resourceWaiting({ data: {}, loading: true }), false);
  // Failed, or idle: never blocks and never reserves.
  assert.equal(resourceWaiting({ data: null, loading: false }), false);
});
test("the energy card keeps a repeat visit's figures and waits on another day's", () => {
  const same = { data: { date: past }, loading: false };
  assert.equal(resourceWaitingFor(same, (d) => d.date === past), false);
  assert.equal(resourceWaitingFor({ ...same, loading: true }, (d) => d.date === past), false);
  assert.equal(resourceWaitingFor({ data: { date: today }, loading: true }, (d) => d.date === past), true);
  assert.equal(resourceWaitingFor<{ date: string }>({ data: null, loading: true }, (d) => d.date === past), true);
  assert.equal(resourceWaitingFor<{ date: string }>({ data: null, loading: false }, (d) => d.date === past), false);
});
test('the energy card reserves its budget block only while that read is pending', () => {
  const card = src('features/nutrition/components/NutritionEnergyCard.tsx');
  assert.match(card, /resourceWaitingFor\(state, \(d\) => d\.date === date\)/);
  assert.match(card, /<StableContent loading=\{waiting\} minHeight=\{energyDetailHeight\(theme\)\} releaseWhenLoaded>/);
});
test("the plan card holds its place instead of offering 'build a plan' while plans load", () => {
  const plan = src('features/meal-plans/components/PlanMeals.tsx');
  assert.ok(plan.indexOf('resourceWaiting(state)') > 0);
  assert.ok(plan.indexOf('resourceWaiting(state)') < plan.indexOf('<BuildPlanPrompt onSetup'));
});

const theme = {
  sizes: { touchTarget: 48 },
  spacing: { xs: 4, sm: 8, md: 12 },
  typography: {
    caption: { fontSize: 12, lineHeight: 16 },
    label: { fontSize: 14, lineHeight: 20 },
    finePrint: { fontSize: 10, lineHeight: 14 },
    explainerBody: { fontSize: 11, lineHeight: 15 },
  },
} as never;
test('reserved heights are the loaded blocks, built from theme tokens', () => {
  assert.equal(energyDetailHeight(theme), 128);
  // Two rows as tall as the label figure (20), the 14 px footnote and two 4 px gaps.
  assert.equal(adherenceBlockHeight(theme), 20 * 2 + 14 + 8);
  assert.equal(loggingProgressHeight(theme), 31);
  // The loaded chart measured 112.2 px; the 7-day card must stay within 2 px of its loaded height.
  assert.ok(Math.abs(WEEKLY_CHART_HEIGHT - 112.2) <= 2);
});
test("the energy card does not say 'set a calorie goal' while the budget read is pending", () => {
  const card = src('features/nutrition/components/NutritionEnergyCard.tsx');
  assert.match(card, /remaining == null && waiting \?/);
});
