// #5134: a fortnight's sleep and a month's zone minutes label every few columns, each in full.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { thinnedAxis } from '../src/shared/ui/chartScale.ts';

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

test('labels keep their full width, stay inside the chart and never overlap', () => {
  // 14 nights and 30 days, at the normal and a doubled text size.
  for (const [count, width] of [[14, 320], [30, 280]] as const) {
    for (const boxWidth of [40, 52, 82]) {
      const placed = thinnedAxis(count, width, 2, boxWidth);
      assert.equal(placed.at(-1)!.index, count - 1, 'the newest is dated');
      assert.ok(placed.length >= 2, `${count} columns, ${boxWidth} wide: ${placed.length} labels`);
      placed.forEach((item, at) => {
        assert.ok(item.left >= 0 && item.left + boxWidth <= width);
        if (at) assert.ok(item.left >= placed[at - 1].left + boxWidth, 'no overlap');
      });
      const steps = new Set(placed.slice(1).map((item, at) => item.index - placed[at].index));
      assert.equal(steps.size <= 1, true, 'evenly spaced');
    }
  }
  assert.deepEqual(thinnedAxis(14, 0, 2, 40), [], 'nothing before the width is measured');
});

test('both charts ask for it and give every column its date', () => {
  const sleep = read('features/health/components/SleepTrendsCard.tsx');
  assert.match(sleep, /thinAxis\n/);
  assert.match(sleep, /label: formatDateDisplay\(point\.label, 'short'\)/);
  const zones = read('features/health/components/RecordedHealthCards.tsx');
  assert.match(zones, /thinAxis=\{window === 'month'\}/);
  assert.doesNotMatch(zones, /index % 7/);
  assert.match(read('shared/ui/StackedBarChart.tsx'), /\{!thinAxis && \(/);
});
