import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

// The four bar charts must paint their gridlines before the bars, so the lines run behind them
// (#4393). React Native's renderer cannot run here, so this reads the JSX order of each chart:
// the grid layer comes first, the bars after, and a goal line (where a chart has one) after them.
const charts = {
  BarChart: '{row}',
  StackedBarChart: '{row}',
  GroupedBarChart: '{svg}',
  SeriesBarChart: '<Svg\n',
} as const;

for (const [name, bars] of Object.entries(charts)) {
  test(`${name}: the grid layer is drawn before the bars (#4393)`, () => {
    const source = readFileSync(new URL(`../src/shared/ui/${name}.tsx`, import.meta.url), 'utf8');
    const grid = source.search(/<ChartGuides\s+part="grid"/);
    assert.ok(grid > 0, 'a grid-only guide layer exists');
    const barsAt = source.indexOf(bars, grid);
    assert.ok(barsAt > grid, 'the bars come after the grid layer');
    const target = source.search(/<ChartGuides\s+part="target"/);
    if (target >= 0) assert.ok(target > barsAt, 'the goal line is drawn over the bars');
    assert.doesNotMatch(source, /<ChartGuides\s+height=/, 'no guide layer is drawn over the bars as one piece');
  });
}
