import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import * as React from 'react';
import { createElement, type ReactElement } from 'react';

// #4353 round 1: Body Battery's red "down N" changes through the day; it must not be re-read each time.
(globalThis as { React?: unknown }).React = React;
const file = new URL('../src/features/nutrition/components/BatteryDrained.tsx', import.meta.url).href;
const stubs = new URL('./fixtures/props-stubs.ts', import.meta.url).href;
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === file && specifier === '../../../shared/ui/AppText') {
      return { url: stubs, shortCircuit: true };
    }
    return next(specifier, context);
  },
});
const server = 'react-dom/server';
const { renderToStaticMarkup } = (await import(server)) as {
  renderToStaticMarkup: (element: ReactElement) => string;
};
const { BatteryDrained } = await import(file);
const { drawn } = await import('./fixtures/props-stubs.ts');

test('the "down N" text is danger-toned and opted out of live announcements', () => {
  const markup = renderToStaticMarkup(createElement(BatteryDrained, { drained: 12.4 }));
  const [text] = drawn(markup);
  assert.equal(text.props.tone, 'danger');
  assert.equal(text.props.accessibilityLiveRegion, 'none');
  assert.match(markup, /down <!-- -->12|down 12/);
});
