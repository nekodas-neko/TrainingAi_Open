import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import * as React from 'react';
import { createElement, type ReactElement } from 'react';

// #4576 A: a collapsible heading is a row with an arrow that shows whether it is open, not centred
// text that reads as a link.
(globalThis as { React?: unknown }).React = React;
const disclosure = new URL('../src/shared/ui/Disclosure.tsx', import.meta.url).href;
const expander = new URL('../src/shared/ui/ExpanderRow.tsx', import.meta.url).href;
const stubs = new URL('./fixtures/props-stubs.ts', import.meta.url).href;
const arrow = 'data:text/javascript,import{createElement as h}from"react";export const DisclosureIcon=(p)=>h("div",{"data-ui":"DisclosureIcon","data-props":JSON.stringify(p)});';
const stubbed = new Set([
  'react-native', './AppButton', './AppText', './IconButton', './Icon', './Pressable', './Stack',
  '../theme/ThemeProvider',
]);
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === disclosure || context.parentURL === expander) {
      if (specifier === './DisclosureIcon') return { url: arrow, shortCircuit: true };
      if (stubbed.has(specifier)) return { url: stubs, shortCircuit: true };
      if (specifier === './useReducedMotion' || specifier === './layoutMotion') {
        return { url: 'data:text/javascript,export const useReducedMotion=()=>false;export const layoutMotion=()=>{};', shortCircuit: true };
      }
    }
    if (specifier === 'react') return next(specifier, { ...context, parentURL: import.meta.url });
    return next(specifier, context);
  },
});
const server = 'react-dom/server';
const { renderToStaticMarkup } = (await import(server)) as {
  renderToStaticMarkup: (element: ReactElement) => string;
};
const { Disclosure } = await import(disclosure);
const { drawn } = await import('./fixtures/props-stubs.ts');

for (const open of [false, true]) {
  test(`a heading that is ${open ? 'open' : 'closed'} draws its title, then the arrow, and says so`, () => {
    const elements = drawn(
      renderToStaticMarkup(createElement(Disclosure, { title: 'Other details', defaultOpen: open })),
    );
    assert.equal(elements.filter((e) => e.ui === 'AppButton').length, 0);
    const row = elements.findIndex((e) => e.ui === 'Pressable');
    assert.deepEqual(elements[row]!.props.accessibilityState, { expanded: open, disabled: false });
    assert.equal(elements[row]!.props.accessibilityLabel, 'Other details');
    assert.deepEqual(elements.slice(row + 1).map((e) => e.ui), ['AppText', 'DisclosureIcon']);
    assert.deepEqual(elements[row + 2]!.props, { expanded: open, tone: 'brand' });
  });
}
