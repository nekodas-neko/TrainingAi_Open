// #4394 row 5: each weight chart carries two labelled gridlines, so a small drift reads as small.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { weightAxis } from '../src/features/health/data/body-view.ts';

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

test('the ends are half units around the readings, at least one unit apart', () => {
  assert.deepEqual(weightAxis([70.1, null, 70.3]), [69.5, 70.5]);
  assert.deepEqual(weightAxis([70.7, 70.9]), [70.5, 71.5]);
  assert.deepEqual(weightAxis([70, 70]), [69.5, 70.5]);
  assert.deepEqual(weightAxis([68.2, 73.7]), [68, 74]);
  assert.equal(weightAxis([null]), undefined);
  for (const [a, b] of [[60.01, 60.02], [99.49, 99.51], [80.5, 81]]) {
    const [low, high] = weightAxis([a, b])!;
    assert.ok(low <= a && high >= b && high - low >= 1, `${a}..${b} in ${low}..${high}`);
  }
});

test('both weight cards ask for a value axis with those two lines', () => {
  const cards = read('features/health/components/BodyWeightCards.tsx');
  assert.equal((cards.match(/endGridlines: true/g) ?? []).length, 2);
  assert.equal((cards.match(/domain: weightAxis\(/g) ?? []).length, 2);
  assert.match(read('shared/ui/LineChart.tsx'), /const ticks = gridlines \|\| yAxis \? \(ends\s*\? \[min, max\]/);
});

test('weights that are all the same sit between the two lines, on a half unit or not', () => {
  for (const value of [70, 70.5, 70.2]) {
    const [low, high] = weightAxis([value, value])!;
    assert.ok(low < value && value < high, `${value} inside ${low}..${high}`);
  }
});
