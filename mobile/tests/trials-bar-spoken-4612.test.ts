import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { otherCardio, typeBars } from '../src/features/trials/data/other-cardio.ts';

// #4612: Other cardio's count bars are spoken with the noun agreeing. Made-up activities.
const dom = await loadDom([
  {
    from: here('../../src/shared/ui/BarChart.tsx'),
    to: here('./bar-chart-stubs.ts'),
    specifiers: ['react-native-svg', './AppText', './Stack', './ChartGuides', '../theme/ThemeProvider'],
  },
]);
const { BarChart } = await import('../src/shared/ui/BarChart.tsx');
const labels = () =>
  [...(globalThis as unknown as { document: Document }).document.querySelectorAll('[aria-label]')].map((el) => el.getAttribute('aria-label'));
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('a count of one is one session, never "1 sessions"; other figures keep value and unit', async () => {
  const swim = (date: string) => ({ date, activityType: 'swim' });
  const result = otherCardio([swim('2026-12-16'), swim('2026-12-08'), swim('2026-12-09')], '2026-12-17');
  const bars = typeBars(result, 'Swim');
  await dom.act(async () =>
    dom.root.render(
      dom.h(BarChart, {
        label: 'Swim',
        unit: bars.unit,
        bars: [
          ...bars.weeks.slice(-3).map((week) => ({ label: week.weekStart, value: week.value, spokenValue: week.spoken, colors: ['#0f0'] })),
          { label: 'plain', value: 7.2, colors: ['#0f0'] },
        ],
      }),
    ),
  );
  assert.deepEqual(labels().slice(1), ['2026-11-30: 0 sessions', '2026-12-07: 2 sessions', '2026-12-14: 1 session', 'plain: 7 sessions']);
});
