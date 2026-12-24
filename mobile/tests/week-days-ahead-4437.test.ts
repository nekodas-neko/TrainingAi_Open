// #4437 1: a day still ahead has no mark; a grey stub means a passed day with no training. Made-up week.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

const dom = await loadDom([
  {
    from: here('../../src/shared/ui/BarChart.tsx'),
    to: here('./week-chart-stubs-4437.ts'),
    specifiers: ['react-native-svg', './AppText', './Stack', './ChartGuides', '../theme/ThemeProvider'],
  },
]);
const { BarChart } = await import('../src/shared/ui/BarChart.tsx');
const document = () => (globalThis as unknown as { document: Document }).document;
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('a passed empty day keeps its stub, a day ahead has none, and each says which it is', async () => {
  await dom.act(async () =>
    dom.root.render(
      dom.h(BarChart, {
        label: 'Week',
        readable: true,
        bars: [
          { label: 'Mon', value: 0, colors: [] },
          { label: 'Tue', value: 0, colors: [], upcoming: true },
        ],
      }),
    ),
  );
  const [, mon, tue] = [...document().querySelectorAll('[aria-label]')];
  assert.equal(mon.getAttribute('aria-label'), 'Mon: 0 kg');
  assert.equal(tue.getAttribute('aria-label'), 'Tue: still to come');
  assert.equal(mon.querySelectorAll('rect').length, 1);
  assert.equal(tue.querySelectorAll('rect').length, 0);
  assert.equal(mon.querySelector('p')!.getAttribute('data-tone'), 'text');
  assert.equal(tue.querySelector('p')!.getAttribute('data-tone'), 'muted');
});

test('the weekly card decides "ahead" from the user’s own date, never from a logged day', () => {
  const card = readFileSync(new URL('../src/features/progress/WeeklyTrainingCard.tsx', import.meta.url), 'utf8');
  assert.match(card, /const today = todayInTz\(timezone\)/);
  assert.match(card, /upcoming: day\.dateKey\.replace\(\/-\/g, '\/'\) > today && !day\.volume && !day\.deloadVolume/);
});
