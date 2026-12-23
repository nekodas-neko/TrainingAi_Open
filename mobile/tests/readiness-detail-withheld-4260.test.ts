import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { createElement, type ReactElement } from 'react';

// #4260: with the readiness score withheld, the detail screen lists no contributors, as the web does.
const at = (path: string) => new URL(path, import.meta.url).href;
const screen = at('../src/features/health/screens/HealthDetailScreen.tsx');
const stubs = at('./fixtures/health-detail-screen-stubs.ts');
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === screen && specifier.startsWith('.'))
      return { url: stubs, shortCircuit: true };
    return next(specifier, context);
  },
});
const server = 'react-dom/server';
const { renderToStaticMarkup } = (await import(server)) as {
  renderToStaticMarkup: (element: ReactElement) => string;
};
const { HealthDetailScreen } = await import(screen);
const { state } = await import(stubs);

function render(score: number | null) {
  state.data = {
    readinessDisplayScore: score,
    nightDate: state.today,
    readinessCompositeContributors: {
      restingHeartRate: { score: 75, gap: 'no_input' },
    },
  };
  return renderToStaticMarkup(
    createElement(HealthDetailScreen, {
      detail: 'readiness',
      onBack: () => {},
    }),
  );
}

test('a withheld score lists nothing under "What goes into this score"', () => {
  assert.doesNotMatch(render(null), /What goes into this score/);
});

test('a scored day still lists what goes into it', () => {
  assert.match(render(72), /What goes into this score/);
});
