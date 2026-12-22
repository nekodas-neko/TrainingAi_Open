import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { defaultTrialState } from '../src/features/trials/data/trial-state.ts';
import { trialById } from '../src/features/trials/registry.ts';
import { fibreGapLine, foodRows, foodSourcesSpec, hasAny, totalLine } from '../src/features/trials/data/food-sources.ts';

// Made-up foods.
const row = (name: string, grams: number, sharePct: number, logs = 3, brand: string | null = null) => ({ name, brand, grams, sharePct, logs });
const answer = (over: Partial<ReturnType<typeof empty>> = {}) => ({ ...empty(), ...over });
const empty = () => ({
  from: '2026-11-01',
  to: '2026-11-30',
  days: 0,
  protein: { totalG: 0, top: [] as ReturnType<typeof row>[] },
  fibre: { totalG: 0, top: [] as ReturnType<typeof row>[], logsWithoutFibre: 0 },
});
const src = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

test('a full history: ten foods each read with rank, grams, share and log count', () => {
  const top = Array.from({ length: 10 }, (_, i) => row(`Food ${i + 1}`, 100 - i * 5, 20 - i, 4));
  const rows = foodRows('protein', top);
  assert.equal(rows.length, 10);
  assert.equal(rows[0].text, '100 g · 20%');
  assert.equal(rows[0].spoken, '1, Food 1: 100 g of protein, 20% of the total, from 4 logs');
  assert.equal(foodRows('fibre', [row('Lentils', 8.4, 100, 1, 'Acme')])[0].spoken, '1, Lentils (Acme): 8.4 g of fibre, 100% of the total, from 1 log');
  assert.equal(totalLine('protein', 1240, 25), '1,240 g of protein over 25 complete days. Shares are of that whole total.');
});

test('a short history: one day, a tiny share reads under 1%, and a single log is singular', () => {
  const rows = foodRows('protein', [row('Egg', 6, 0.4, 1)]);
  assert.match(rows[0].text, /6 g · <1%/);
  assert.match(rows[0].spoken, /from 1 log$/);
  assert.equal(totalLine('protein', 6, 1), '6 g of protein over 1 complete day. Shares are of that whole total.');
});

test('an empty history has nothing to show, and says how many logs had no fibre value', () => {
  assert.equal(hasAny(answer()), false);
  assert.equal(hasAny(answer({ protein: { totalG: 6, top: [row('Egg', 6, 100)] } })), true);
  assert.equal(fibreGapLine(answer()), null);
  assert.equal(fibreGapLine(answer({ fibre: { totalG: 0, top: [], logsWithoutFibre: 1 } })), '1 log had no fibre value stored, so it adds nothing to fibre.');
  assert.match(fibreGapLine(answer({ fibre: { totalG: 0, top: [], logsWithoutFibre: 4 } }))!, /^4 logs had no fibre value stored, so they add nothing/);
});

test('the answer is parsed strictly and held in memory only', () => {
  assert.equal(foodSourcesSpec.cache(), false);
  assert.equal(foodSourcesSpec.path, '/api/trials/food-sources');
  assert.ok(foodSourcesSpec.schema.safeParse({ ...empty(), days: 3 }).success);
  assert.equal(foodSourcesSpec.schema.safeParse({ ...empty(), protein: { totalG: '5', top: [] } }).success, false);
  assert.equal(foodSourcesSpec.schema.safeParse({ ...empty(), days: 1.5 }).success, false);
});

test('it is registered, off by default, owns no saved view, reads through its gate and shows no friend surface', () => {
  assert.equal(trialById('food-sources')?.screen, 'more-trial-food-sources');
  assert.equal(defaultTrialState()['food-sources'].on, false);
  assert.deepEqual(TRIAL_VIEWS['food-sources'](), []);
  assert.match(src('features/trials/screens/FoodSourcesTrialScreen.tsx'), /useTrialGate\('food-sources'/);
  assert.match(src('app/trial-screens.ts'), /more-trial-food-sources/);
});

test('the screen and basis say only complete days count (#4784)', () => {
  assert.match(src('features/trials/data/food-sources.ts'), /Only days marked complete count, by the rule the counted days use/);
  assert.doesNotMatch(src('features/trials/data/food-sources.ts'), /Counted from what you logged/);
  assert.match(src('features/trials/screens/FoodSourcesTrialScreen.tsx'), /No complete day with protein or fibre yet/);
});
