// #4417 row 2: Steps and Water are each one card, today's figure heading its 14-day chart.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

const cards = here('../../src/features/health/components/BodyActivityCards.tsx');
const metric = here('../../src/features/health/components/HealthMetricCard.tsx');
const stubs = here('./body-metric-card-stubs-4417.ts');
const ui = ['../../../shared/ui', '../../../shared/theme/ThemeProvider', '../data/models'];
const dom = await loadDom([
  {
    from: cards,
    to: stubs,
    specifiers: [
      ...ui,
      '../../../shared/theme/tokens',
      '../../workouts/data/WorkoutDataProvider',
      '../../workouts/components/ResourceStatus',
      '../../nutrition/data/budget-line',
      '../../nutrition/data/energy-model',
      '../../nutrition/data/NutritionProvider',
      '../../nutrition/data/useRecordedIntake',
      '../data/HealthDataProvider',
      '../data/body-models',
      '../../devices/data/ring-battery',
      '../../devices/useRingAlertLevel',
      './HealthResourceHeader',
      './RangeBar',
    ],
  },
  { from: metric, to: stubs, specifiers: ui },
]);
const { StepsCard, WaterCard } = await import(cards);
const { world } = await import('./fixtures/body-metric-card-stubs-4417.ts');

// A made-up fortnight: a week at one level, then a lower yesterday.
const days = Array.from({ length: 14 }, (_, i) => ({
  date: `2026-01-${String(i + 2).padStart(2, '0')}`,
  steps: i === 12 ? 8500 : i === 13 ? 6240 : 9000,
  waterMl: i === 12 ? 1400 : 2000,
  proteinPerKg: null,
}));
const done: string[] = [];
async function show(card: unknown, props: object) {
  await dom.act(async () => {
    dom.root.render(
      dom.h(card, { onOpen: () => done.push('open'), onLog: () => done.push('log'), ...props }),
    );
  });
  return [...document.querySelectorAll('#root h2, #root p, #root small, #root figure, #root button')].map(
    (node) => node.textContent,
  );
}

test('Steps: the figure, then 14 days and the change, then the chart, with both actions', async () => {
  world.trends = { trends: days };
  assert.deepEqual(await show(StepsCard, { steps: 6240, answered: true }), [
    'Steps',
    '6,240 steps today',
    '14 days · ▼ 500 steps vs last week',
    'View Steps history',
    'Log Steps',
    'chart of Steps',
  ]);
  await dom.click('View Steps history');
  await dom.click('Log Steps');
  assert.deepEqual(done, ['open', 'log']);
});

test('Water: the same, with its goal bar kept', async () => {
  world.trends = { trends: days };
  assert.deepEqual(await show(WaterCard, { waterMl: 1250, goalMl: 2500, answered: true }), [
    'Water',
    '1.3 L today',
    '14 days · ▼ 0.6 L vs last week',
    'View Water history',
    'Log Water',
    'chart of Water',
    'goal bar',
    'Goal: 2.5 L',
  ]);
});

test('only the change takes the good or bad colour; the rest of the line stays muted', async () => {
  world.trends = { trends: days };
  await show(StepsCard, { steps: 6240, answered: true });
  const coloured = [...document.querySelectorAll('#root [data-color]')];
  assert.deepEqual(coloured.map((node) => node.textContent), ['▼ 500 steps vs last week']);
});

test('a first load holds the chart’s place, without hiding the figure or the plus', async () => {
  world.trends = null;
  world.loading = true;
  for (const [card, props] of [[StepsCard, { steps: 6240 }], [WaterCard, { waterMl: 1250, goalMl: 2500 }]] as const) {
    const lines = await show(card, props);
    assert.ok(lines.includes('place held: true'));
    assert.ok(lines.some((line) => line?.startsWith('Log ')));
    assert.ok(lines.some((line) => line?.endsWith(' today')));
  }
  world.loading = false;
});

test('with no readings the figure and its actions stay, and no chart is promised', async () => {
  world.trends = null;
  assert.deepEqual(await show(StepsCard, { steps: null }), [
    'Steps',
    '— steps today',
    'View Steps history',
    'Log Steps',
  ]);
});

test('the panel has no separate Steps tile beside the card', () => {
  const panel = readFileSync(new URL('../src/features/health/components/BodyPanel.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(panel, /title="Steps"/);
  assert.match(panel, /<StepsCard/);
});
