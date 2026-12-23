import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { emptyDays, emptyDaysLine, hasNutrientDays, nutrientDaysSpec, nutrientRows, proteinDayRows } from '../src/features/trials/data/nutrient-days.ts';

// Made-up days and numbers.
const v = (total: number | null, logsWithValue: number) => ({ total, logsWithValue });
const day = (date: string, over: Record<string, unknown> = {}) => ({
  date, logs: 3, fibre: v(12, 2), sugar: v(null, 0), sodium: v(800, 3), satFat: v(6.5, 3), ...over,
});
const answer = (days: ReturnType<typeof day>[]) => ({ from: '2026-11-01', to: '2026-11-30', days, slots: [] });
const src = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

test('a full history: each nutrient lists its days newest first, with how many foods had a value', () => {
  const two = answer([day('2026-11-18'), day('2026-11-19')]);
  assert.deepEqual(nutrientRows(two, 'fibre').map((row) => row.date), ['2026-11-19', '2026-11-18']);
  assert.deepEqual(
    (['fibre', 'sugar', 'sodium', 'satFat'] as const).map((key) => [nutrientRows(two, key)[0].value, nutrientRows(two, key)[0].note]),
    [['12 g', '2 of 3 foods had a value'], ['not recorded', null], ['800 mg', '3 of 3 foods had a value'], ['6.5 g', '3 of 3 foods had a value']],
  );
  assert.match(nutrientRows(two, 'sugar')[0].spoken, /not recorded$/);
});

test('a missing nutrient reads as not recorded, never as 0, and a recorded zero is still a value', () => {
  const missing = nutrientRows(answer([day('2026-11-18', { logs: 1, fibre: v(null, 0) })]), 'fibre')[0];
  assert.deepEqual([missing.value, missing.amount], ['not recorded', null]);
  const zero = nutrientRows(answer([day('2026-11-18', { logs: 1, fibre: v(0, 1) })]), 'fibre')[0];
  assert.deepEqual([zero.value, zero.note], ['0 g', '1 of 1 food had a value']);
});

test('protein by day is the counted days marked complete, never today and never an unread figure', () => {
  const counted = (date: string, proteinG: number | null, over: Record<string, unknown> = {}) => ({ date, isToday: false, proteinG, foodLoggingComplete: true, ...over });
  const rows = proteinDayRows([counted('2026-11-17', 120), counted('2026-11-18', null), counted('2026-11-19', 90, { foodLoggingComplete: false }), counted('2026-11-20', 50, { isToday: true }), counted('2026-11-21', 0)]);
  assert.deepEqual(rows.map((row) => [row.date, row.value]), [['2026-11-21', '0 g'], ['2026-11-17', '120 g']]);
});

test('a short history shows the one day, and days with no food are counted, not listed', () => {
  const short = answer([day('2026-11-17', { logs: 0, fibre: v(null, 0), sugar: v(null, 0), sodium: v(null, 0), satFat: v(null, 0) }), day('2026-11-18')]);
  assert.equal(nutrientRows(short, 'fibre').length, 1);
  assert.equal(emptyDays(short), 1);
  assert.equal(emptyDaysLine(1), '1 day in this window had no food logged and is not shown.');
  assert.equal(emptyDaysLine(4), '4 days in this window had no food logged and are not shown.');
  assert.equal(emptyDaysLine(0), null);
});

test('an empty history has nothing to show', () => {
  const none = day('2026-11-18', { logs: 0, fibre: v(null, 0), sugar: v(null, 0), sodium: v(null, 0), satFat: v(null, 0) });
  assert.equal(hasNutrientDays(answer([none])), false);
  assert.equal(hasNutrientDays(answer([])), false);
  assert.equal(hasNutrientDays(answer([day('2026-11-18')])), true);
});

test('no target, no verdict: the words never call a day high or low or advise anything', () => {
  const text = src('features/trials/data/nutrient-days.ts') + src('features/trials/screens/NutrientSourcesTrialScreen.tsx');
  assert.doesNotMatch(text, /\b(high|low|too much|too little|should|recommended|healthy|unhealthy|target|limit)\b/i);
});

test('the answer is parsed strictly and held in memory only', () => {
  assert.equal(nutrientDaysSpec.cache(), false);
  assert.equal(nutrientDaysSpec.path, '/api/trials/nutrient-days');
  assert.ok(nutrientDaysSpec.schema.safeParse(answer([day('2026-11-18')])).success);
  assert.equal(nutrientDaysSpec.schema.safeParse(answer([day('2026-11-18', { fibre: v(12, -1) })])).success, false);
  assert.equal(nutrientDaysSpec.schema.safeParse(answer([day('2026-11-18', { sodium: { total: '8', logsWithValue: 1 } })])).success, false);
});
