import assert from 'node:assert/strict';
import { test } from 'node:test';
import { trendEmptyLine } from '../src/features/health/progressPresentation.ts';

test('a Trends view without enough data shows the server sentence (#4393)', () => {
  assert.equal(trendEmptyLine('Only 4 paired days so far.'), 'Only 4 paired days so far.');
  assert.equal(trendEmptyLine('  Not enough rated sessions yet. '), 'Not enough rated sessions yet.');
});

test('an empty insight keeps the generic line (#4393)', () => {
  for (const empty of ['', '   ', null, undefined]) {
    assert.equal(trendEmptyLine(empty), 'Keep logging to unlock this trend');
  }
});

// #4436 item 11: the server's generic sentence repeats the heading, so it draws no line.
test('the generic server sentence draws no line under the heading', () => {
  assert.equal(trendEmptyLine('Not enough paired data yet.'), null);
  assert.equal(trendEmptyLine('  Not enough paired data yet. '), null);
});

test('every Trends view says what it compares, once, under the chips', async () => {
  const { TREND_VIEW_DESCRIPTION } = await import('@trainingai/shared/health/trend-view-notes');
  const { readFileSync } = await import('node:fs');
  const panel = readFileSync(
    new URL('../src/features/health/components/ProgressPanel.tsx', import.meta.url),
    'utf8',
  );
  const views = [...panel.matchAll(/\{ value: '([a-z-]+)', label:/g)].map((m) => m[1]);
  assert.equal(views.length, 9);
  for (const view of views) {
    assert.ok(TREND_VIEW_DESCRIPTION[view], `${view} has a description`);
    assert.doesNotMatch(TREND_VIEW_DESCRIPTION[view], /—/);
  }
  assert.equal((panel.match(/\{TREND_VIEW_DESCRIPTION\[view\]\}/g) ?? []).length, 1);
});
