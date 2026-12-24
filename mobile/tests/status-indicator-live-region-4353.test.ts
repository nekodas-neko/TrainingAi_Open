import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import * as React from 'react';
import { createElement, type ReactElement } from 'react';

// The runner compiles JSX to React.createElement.
(globalThis as { React?: unknown }).React = React;

// #4353 round 1: StatusIndicator speaks through announceForAccessibility, once. Its wrapper must not
// also be a live region, or Android reads the subtree again on every busy on/off and new error.
const file = new URL('../src/shared/ui/StatusIndicator.tsx', import.meta.url).href;
const stubs = new URL('./fixtures/props-stubs.ts', import.meta.url).href;
const stubbed = new Set([
  'react-native',
  '../theme/ThemeProvider',
  './LoadingIndicator',
  './IconButton',
  './AppButton',
  './AppText',
  './Sheet',
  './Pressable',
  './rereading',
]);
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === file && stubbed.has(specifier)) return { url: stubs, shortCircuit: true };
    return next(specifier, context);
  },
});
const server = 'react-dom/server';
const { renderToStaticMarkup } = (await import(server)) as {
  renderToStaticMarkup: (element: ReactElement) => string;
};
const { StatusIndicator } = await import(file);
const { drawn } = await import('./fixtures/props-stubs.ts');

for (const [name, props] of [
  ['idle', {}],
  ['busy', { busy: true }],
  ['error', { error: 'Offline' }],
] as const) {
  test(`the ${name} StatusIndicator wrapper carries no live region`, () => {
    const [wrapper] = drawn(renderToStaticMarkup(createElement(StatusIndicator, { label: 'Sync', ...props })));
    assert.equal(wrapper.ui, 'View');
    assert.equal(wrapper.props.accessibilityLiveRegion, undefined);
  });
}
