import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { defaultTrialState } from '../src/features/trials/data/trial-state.ts';
import { trialById } from '../src/features/trials/registry.ts';
import { dayLines, dayRows, emptyDays, emptyDaysLine, hasNutrientDays, nutrientDaysSpec } from '../src/features/trials/data/nutrient-days.ts';

// Made-up days and numbers.
const v = (total: number | null, logsWithValue: number) => ({ total, logsWithValue });
const day = (date: string, over: Record<string, unknown> = {}) => ({
  date, logs: 3, fibre: v(12, 2), sugar: v(null, 0), sodium: v(800, 3), satFat: v(6.5, 3), ...over,
});
const answer = (days: ReturnType<typeof day>[]) => ({ from: '2026-11-01', to: '2026-11-30', days, slots: [] });
const src = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

test('a full history: each day lists the four nutrients with how many foods had a value, newest first', () => {
  const rows = dayRows(answer([day('2026-11-18'), day('2026-11-19')]));
  assert.equal(rows.length, 2);
  assert.match(rows[0].title, /19/);
  assert.deepEqual(rows[0].lines, [
    'Fibre: 12 g (2 of 3 foods had a value)',
    'Sugar: not recorded',
    'Sodium: 800 mg (3 of 3 foods had a value)',
    'Saturated fat: 6.5 g (3 of 3 foods had a value)',
  ]);
  assert.match(rows[0].spoken, /Sugar: not recorded/);
});

test('a missing nutrient reads as not recorded, never as 0, and a day with none of them says so', () => {
  const lines = dayLines(day('2026-11-18', { logs: 1, fibre: v(null, 0) }));
  assert.equal(lines[0], 'Fibre: not recorded');
  assert.ok(lines.every((line) => !/: 0 /.test(line)));
  const none = day('2026-11-18', { logs: 1, fibre: v(null, 0), sugar: v(null, 0), sodium: v(null, 0), satFat: v(null, 0) });
  assert.deepEqual(dayRows(answer([none]))[0].lines, ['None of these four nutrients is recorded on this day’s foods.']);
  assert.equal(dayLines(day('2026-11-18', { logs: 1, fibre: v(0, 1) }))[0], 'Fibre: 0 g (1 of 1 food had a value)', 'a recorded zero is still a value');
});

test('a short history shows the one day, and days with no food are counted, not listed', () => {
  const short = answer([day('2026-11-17', { logs: 0, fibre: v(null, 0), sugar: v(null, 0), sodium: v(null, 0), satFat: v(null, 0) }), day('2026-11-18')]);
  assert.equal(dayRows(short).length, 1);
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
  const text = src('features/trials/data/nutrient-days.ts') + src('features/trials/screens/NutrientDaysTrialScreen.tsx');
  assert.doesNotMatch(text, /\b(high|low|too much|too little|should|recommended|healthy|unhealthy|target|limit)\b/i);
});

test('the answer is parsed strictly and held in memory only', () => {
  assert.equal(nutrientDaysSpec.cache(), false);
  assert.equal(nutrientDaysSpec.path, '/api/trials/nutrient-days');
  assert.ok(nutrientDaysSpec.schema.safeParse(answer([day('2026-11-18')])).success);
  assert.equal(nutrientDaysSpec.schema.safeParse(answer([day('2026-11-18', { fibre: v(12, -1) })])).success, false);
  assert.equal(nutrientDaysSpec.schema.safeParse(answer([day('2026-11-18', { sodium: { total: '8', logsWithValue: 1 } })])).success, false);
});

test('it is registered, off by default, owns no saved view and reads through its gate', () => {
  assert.equal(trialById('nutrient-days')?.screen, 'more-trial-nutrient-days');
  assert.equal(defaultTrialState()['nutrient-days'].on, false);
  assert.deepEqual(TRIAL_VIEWS['nutrient-days'](), []);
  const screen = src('features/trials/screens/NutrientDaysTrialScreen.tsx');
  assert.match(screen, /useTrialGate\('nutrient-days'/);
  assert.match(screen, /Check your connection and try again\./);
  assert.match(screen, /action="Retry"/);
  assert.match(screen, /accessibilityLabel=\{row\.spoken\}/);
  assert.match(src('app/App.tsx'), /more-trial-nutrient-days/);
});
