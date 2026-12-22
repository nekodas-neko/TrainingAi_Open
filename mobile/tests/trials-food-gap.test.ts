import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { emptyNutrition, nutritionView, type NutritionState } from '../src/features/nutrition/data/NutritionStore.ts';
import {
  GAP_LIST,
  gapLine,
  gapRows,
  proteinGap,
  usualFoodsSpec,
  type UsualFoodsAnswer,
} from '../src/features/trials/data/food-gap.ts';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { TRIALS } from '../src/features/trials/registry.ts';

const TODAY = '2026-12-16';
const log = (id: string, proteinG: number) => ({ id, date: TODAY, mealTypeId: 'm', proteinG, calories: 100, carbsG: 5, fatG: 2, foodItem: { id: `f-${id}` } });
/** What the phone holds for today: no connection is involved anywhere in this file. */
function held(proteinTarget: number | null, logs: ReturnType<typeof log>[], loaded = true): NutritionState {
  return {
    ...emptyNutrition,
    data: { ...emptyNutrition.data, targets: proteinTarget === null ? {} : { proteinG: proteinTarget }, days: { [TODAY]: logs } as never },
    loaded: loaded ? [`logs:${TODAY}`] : [],
  };
}

const food = (name: string, usualProteinG: number, logs: number, usualGrams = 100, brand: string | null = null) => ({
  name, brand, servingSizeG: 100, usualQuantity: 1, usualGrams, usualProteinG, logs,
});
const FULL: UsualFoodsAnswer = {
  from: '2026-10-18',
  to: TODAY,
  foods: [
    food('Test yogurt', 20, 12, 200),
    food('Test whey', 24, 9, 30),
    food('Test tuna', 26, 4, 110),
    food('Test oats', 5, 20, 50),
    food('Test chicken', 38.5, 3, 150),
    food('Test once', 38, 1), // logged once: no usual portion
    food('Test water', 0, 30), // no protein
    ...['A', 'B', 'C', 'D', 'E'].map((x) => food(`Filler ${x}`, 2, 2)),
  ],
  meals: [{ name: 'Test bowl', usualProteinG: 41, logs: 6 }],
};

test('the protein to go is the same figure the Nutrition day card shows: the stored target less the logged protein, in whole grams', () => {
  const state = held(150, [log('a', 60.4), log('b', 51.6)]);
  const gap = proteinGap(state, TODAY);
  assert.deepEqual(gap, { kind: 'gap', targetG: 150, eatenG: 112, toGoG: 38 });
  const view = nutritionView(state, TODAY);
  assert.equal(gap.kind === 'gap' && gap.eatenG, Math.round(view.totals!.proteinG), 'the figure the day card rounds');
  assert.equal(gap.kind === 'gap' && gap.targetG, Math.round(view.targets.proteinG!));
  assert.equal(gapLine(gap), '38 g to go (112 of 150 g).');
});

test('the scaled target the day card prefers wins, a reached target says so, and a missing target or unread day is not zero', () => {
  assert.deepEqual(proteinGap(held(150, [log('a', 100)]), TODAY, 170), { kind: 'gap', targetG: 170, eatenG: 100, toGoG: 70 });
  const reached = proteinGap(held(150, [log('a', 152)]), TODAY);
  assert.deepEqual(reached, { kind: 'reached', targetG: 150, eatenG: 152 });
  assert.equal(gapLine(reached), 'Protein target reached: 152 g of 150 g.');
  assert.deepEqual(proteinGap(held(null, [log('a', 10)]), TODAY), { kind: 'no-target' });
  assert.deepEqual(proteinGap(held(0, [log('a', 10)]), TODAY), { kind: 'no-target' });
  assert.deepEqual(proteinGap(held(150, [], false), TODAY), { kind: 'unread' });
  assert.deepEqual(proteinGap(emptyNutrition, TODAY), { kind: 'unread' });
  assert.deepEqual(proteinGap(held(150, []), TODAY), { kind: 'gap', targetG: 150, eatenG: 0, toGoG: 150 }, 'a day read with nothing logged is zero eaten');
  assert.match(gapLine({ kind: 'unread' }), /could not be read/);
});

test('a full history: the foods and saved meals nearest the gap, each at its usual portion, most-logged first', () => {
  const rows = gapRows(FULL, 38);
  assert.equal(rows.length, GAP_LIST);
  assert.deepEqual(
    rows.map((row) => row.text),
    [
      'Test oats: 50 g, 5 g protein, 20 logs',
      'Test yogurt: 200 g, 20 g protein, 12 logs',
      'Test whey: 30 g, 24 g protein, 9 logs',
      'Saved meal Test bowl: 41 g protein, 6 logs',
      'Test tuna: 110 g, 26 g protein, 4 logs',
      'Test chicken: 150 g, 39 g protein, 3 logs',
      'Filler A: 100 g, 2 g protein, 2 logs',
      'Filler B: 100 g, 2 g protein, 2 logs',
    ],
  );
  assert.ok(!rows.some((row) => /once|water|Filler C/.test(row.text)), 'one log has no usual portion; no protein is not a source; the furthest are cut');
  assert.equal(rows[3].spoken, 'Saved meal Test bowl: 41 g protein, 6 logs.', 'TalkBack reads each row with its label');
  assert.doesNotMatch(JSON.stringify(rows).toLowerCase(), /should|try|eat |recommend|aim/, 'no advice');
});

test('a food and its brand read together, and a short or empty history gives no rows', () => {
  const branded = gapRows({ ...FULL, foods: [food('Skyr', 20, 3, 170, 'Test dairy')], meals: [] }, 20);
  assert.equal(branded[0].text, 'Skyr (Test dairy): 170 g, 20 g protein, 3 logs');
  assert.equal(gapRows({ ...FULL, foods: [food('Skyr', 20, 1)], meals: [{ name: 'Bowl', usualProteinG: 40, logs: 1 }] }, 20).length, 0);
  assert.equal(gapRows({ ...FULL, foods: [], meals: [] }, 38).length, 0);
});

test('the read is the usual-foods route over 60 days, held in memory, and parses what it answers', () => {
  assert.equal(usualFoodsSpec.path, '/api/trials/usual-foods');
  assert.deepEqual(usualFoodsSpec.query, { days: '60' });
  assert.equal(usualFoodsSpec.cache(), false);
  assert.ok(usualFoodsSpec.schema.safeParse(FULL).success);
  assert.ok(!usualFoodsSpec.schema.safeParse({ ...FULL, foods: [{ name: 'x' }] }).success);
});

test('it is in the hub, writes nothing, and has no saved views to forget', () => {
  assert.ok(TRIALS.some((trial) => trial.id === 'food-gap'));
  assert.deepEqual(TRIAL_VIEWS['food-gap'](), []);
  const root = new URL('../src/features/trials/', import.meta.url);
  const source = ['screens/FoodGapTrialScreen.tsx', 'data/food-gap.ts'].map((p) => readFileSync(new URL(p, root), 'utf8')).join('\n');
  assert.doesNotMatch(source, /logFoods|\.write\(|POST|PUT|PATCH|DELETE|setTargets/, 'nothing is logged and the target is not changed');
  assert.match(source, /useTrialResource\(usualFoodsSpec, gate\)/, 'the read goes through the gate');
  assert.match(readFileSync(new URL('data/food-gap.ts', root), 'utf8'), /nutritionView\(state, today\)/, 'today comes from the store’s own view');
});
