// #4436: every card title on the Training panel is one header, so size, colour and spacing agree.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { trendTitleCaption } from '../src/features/health/data/training-view.ts';

const read = (path: string) => readFile(new URL(`../src/${path}`, import.meta.url), 'utf8');

test('every card title on the Training panel goes through HealthResourceHeader', async () => {
  const panel = await read('features/health/components/TrainingPanel.tsx');
  const weekly = await read('features/progress/WeeklyTrainingCard.tsx');
  // No title is drawn by hand: no eyebrow or card-title text outside the shared header.
  for (const source of [panel, weekly]) {
    assert.doesNotMatch(source, /variant="eyebrow"/);
    assert.doesNotMatch(source, /variant="cardTitle"/);
  }
  const titles = [...panel.matchAll(/<HealthResourceHeader\s+title=\{?["']([^"']+)["']/g)].map((m) => m[1]);
  assert.deepEqual(
    [...new Set(titles)].sort(),
    [
      'AI Periodization',
      'Activities This Week',
      'Movement Balance',
      'Muscle Volume This Week',
      'Training Load',
      'Workout Density',
    ].sort(),
  );
  // The trend cards pass their title through the same header.
  assert.match(panel, /<HealthResourceHeader\s+title=\{title\}/);
  assert.match(panel, /header=\{<HealthResourceHeader title="Training Load"/);
});

test('the 14-day time frame is a caption, with no dash', () => {
  assert.equal(trendTitleCaption(null), '14 days');
  assert.equal(trendTitleCaption('3 days missing'), '14 days · 3 days missing');
});
