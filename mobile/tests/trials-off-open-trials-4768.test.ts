import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import * as React from 'react';
import { createElement, type ReactElement } from 'react';
import { initialNavigation, pop, push } from '../src/app/navigation/stack.ts';

// #4768 item 5: a Trial's off screen has a button to the hub, not text only.
(globalThis as { React?: unknown }).React = React;
const file = new URL('../src/features/trials/components/TrialOff.tsx', import.meta.url).href;
const stubs = new URL('./fixtures/trial-off-stubs.ts', import.meta.url).href;
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === file && specifier === '../../../shared/ui') {
      return { url: stubs, shortCircuit: true };
    }
    return next(specifier, context);
  },
});
const server = 'react-dom/server';
const { renderToStaticMarkup } = (await import(server)) as { renderToStaticMarkup: (e: ReactElement) => string };
const { TrialOff } = await import(file);
const { OpenTrialsProvider } = await import('../src/features/trials/components/OpenTrials.tsx');

test('with a way to the hub the off card offers Open Trials', () => {
  const html = renderToStaticMarkup(
    createElement(OpenTrialsProvider, { open: () => {} }, createElement(TrialOff)),
  );
  assert.match(html, /data-action="Open Trials"/);
  assert.match(html, /data-has-handler="true"/);
});

test('with no hub offered the card is the words only, as before', () => {
  const html = renderToStaticMarkup(createElement(TrialOff));
  assert.match(html, /data-action=""/);
  assert.match(html, /data-has-handler="false"/);
});

test('opening the hub from a Trial returns to the hub already on the stack, not a second copy', () => {
  let nav = push(initialNavigation, { screen: 'more-trials' });
  nav = push(nav, { screen: 'more-trial-sleep-debt' });
  nav = push(nav, { screen: 'more-trials' });
  assert.deepEqual(nav.stack.map((e) => e.screen), ['more-trials']);
  assert.equal(pop(nav).stack.length, 0);
});
