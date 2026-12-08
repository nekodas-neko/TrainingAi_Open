import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { createElement, type ReactElement } from 'react';

// #4345 items 8 and 9, rendered: the real Year in review screen over plain stand-ins.
const at = (path: string) => new URL(path, import.meta.url).href;
const screen = at('../src/features/settings/screens/YearReviewScreen.tsx');
const stubs = at('./fixtures/year-review-stubs.ts');
const replaced =
  /^((\.\.\/)+shared\/(ui|theme\/ThemeProvider)|\.\.\/\.\.\/workouts\/(data\/WorkoutDataProvider|logging\/WorkoutJournalProvider|WorkoutProvider))$/;
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === screen && replaced.test(specifier)) return { url: stubs, shortCircuit: true };
    return next(specifier, context);
  },
});
const server = 'react-dom/server';
const { renderToStaticMarkup } = (await import(server)) as { renderToStaticMarkup: (e: ReactElement) => string };
const { YearReviewScreen } = await import(screen);
const { state } = await import(stubs);

const data = {
  sessionCount: 40, totalSets: 800, totalVolumeKg: 52000, totalMinutes: 2400, prCount: 3, longestWeeklyStreak: 5,
  monthlySessionCounts: [3, 4, 5, 6, 3, 2, 4, 5, 6, 2, 1, 3],
  topExercises: [{ exerciseName: 'Made-up Row', setCount: 12, first1rm: 90, last1rm: 98.04, exerciseType: 'weighted' }],
  biggestPr: { exerciseName: 'Made-up Press', estimated1rm: 98.04, exerciseType: 'weighted' },
};
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
function render() {
  state.data = data;
  state.chart = null;
  return text(renderToStaticMarkup(createElement(YearReviewScreen, { onBack: () => {} })));
}

test('Sessions by month has a value axis, as the week chart does', () => {
  render();
  assert.equal(state.chart?.yAxis, true);
});
test('the biggest record prints the figure as the week row does', () => {
  assert.match(render(), /98 kg est\. 1RM/);
  assert.doesNotMatch(render(), /98\.0 kg|estimated 1RM/);
});
