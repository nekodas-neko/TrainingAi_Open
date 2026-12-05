import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { createElement, type ReactElement } from 'react';

// #4249 item 1, rendered: the plan-progress hook reads a lift's unit from the durable per-name map
// (`preferences.unitsByName`), so a pounds lift not trained for two weeks still reads in pounds.
const at = (path: string) => new URL(path, import.meta.url).href;
const parent = at('../src/features/health/data/usePlanProgress.ts');
const stubs = at('./fixtures/unit-and-rm-stubs.ts');
registerHooks({
  resolve(specifier, context, next) {
    if (
      context.parentURL === parent &&
      /^(\.\.\/\.\.\/workouts\/data\/WorkoutDataProvider|\.\.\/\.\.\/workouts\/logging\/WorkoutJournalProvider)$/.test(specifier)
    )
      return { url: stubs, shortCircuit: true };
    return next(specifier, context);
  },
});
const server = 'react-dom/server';
const { renderToStaticMarkup } = (await import(server)) as {
  renderToStaticMarkup: (element: ReactElement) => string;
};
const { state } = await import(stubs);
const { usePlanProgress } = await import('../src/features/health/data/usePlanProgress.ts');

function Probe({ name }: { name: string }) {
  const { unitOf } = usePlanProgress({ next: true });
  return createElement('span', null, unitOf(name));
}

test('a pounds lift keeps its unit from the durable per-name map, with no saved workout', () => {
  state.unitsByName = { 'test press': 'lb' };
  assert.equal(renderToStaticMarkup(createElement(Probe, { name: 'Test Press' })).replace(/<[^>]+>/g, ''), 'lb');
  // The name is matched the way the workout screens do: case and spacing do not matter.
  assert.equal(renderToStaticMarkup(createElement(Probe, { name: ' test PRESS ' })).replace(/<[^>]+>/g, ''), 'lb');
  assert.equal(renderToStaticMarkup(createElement(Probe, { name: 'Test Row' })).replace(/<[^>]+>/g, ''), 'kg');
  state.unitsByName = {};
});
