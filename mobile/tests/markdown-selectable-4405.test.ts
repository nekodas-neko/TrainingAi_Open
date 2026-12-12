import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import * as React from 'react';
import { createElement, type ReactElement } from 'react';

// #4405 item 4: a Coach reply can be selected; every other MarkdownText stays as it was.
(globalThis as { React?: unknown }).React = React;
const file = new URL('../src/shared/ui/MarkdownText.tsx', import.meta.url).href;
const stubs = new URL('./fixtures/props-stubs.ts', import.meta.url).href;
const swapped = new Set(['react-native', './AppText', './Stack', '../theme/ThemeProvider']);
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === file && swapped.has(specifier))
      return { url: stubs, shortCircuit: true };
    return next(specifier, context);
  },
});
const server = 'react-dom/server';
const { renderToStaticMarkup } = (await import(server)) as {
  renderToStaticMarkup: (element: ReactElement) => string;
};
const { MarkdownText } = await import(file);
const { drawn } = await import('./fixtures/props-stubs.ts');
const sample = '# Title\n\nA paragraph with **bold**.\n\n- one\n- two';
const texts = (props: Record<string, unknown>) =>
  drawn(renderToStaticMarkup(createElement(MarkdownText, { children: sample, ...props })))
    .filter((e) => e.ui === 'AppText')
    .filter((e) => e.props.variant !== undefined);

test('selectable reaches every text block', () => {
  const blocks = texts({ selectable: true });
  // heading, paragraph and two bullets; the other three are the two bullet
  // markers and a bold run, which sits inside a selectable block and inherits it.
  assert.equal(blocks.filter((b) => b.props.selectable === true).length, 4);
  assert.equal(blocks.filter((b) => b.props.selectable !== true).length, 3);
});
test('without it no block asks to be selectable', () => {
  assert.ok(texts({}).every((b) => b.props.selectable === undefined));
});
