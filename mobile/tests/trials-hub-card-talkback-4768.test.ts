import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import * as React from 'react';
import { createElement, type ReactElement } from 'react';

// #4768 item 4: what the hub card hands to TalkBack.
(globalThis as { React?: unknown }).React = React;
const file = new URL('../src/features/trials/components/TrialCard.tsx', import.meta.url).href;
const stubs = new URL('./fixtures/trial-card-props-stubs.ts', import.meta.url).href;
registerHooks({
  resolve(specifier, context, next) {
    if (
      context.parentURL === file &&
      ['react-native', '../../../shared/ui', '../../../shared/theme/ThemeProvider', './TrialNote', './SaveFailedNote'].includes(specifier)
    ) {
      return { url: stubs, shortCircuit: true };
    }
    return next(specifier, context);
  },
});
const server = 'react-dom/server';
const { renderToStaticMarkup } = (await import(server)) as { renderToStaticMarkup: (e: ReactElement) => string };
const { TrialCard } = await import(file);
const { drawn } = await import('./fixtures/trial-card-props-stubs.ts');
const noop = () => {};
const draw = (on: boolean) =>
  drawn(
    renderToStaticMarkup(
      createElement(TrialCard, {
        id: 'sleep-debt',
        name: 'Sleep debt',
        sentence: 'A made-up sentence.',
        on,
        lastOpened: null,
        verdict: null,
        note: '',
        failed: false,
        onToggle: noop,
        onOpen: noop,
        onVerdict: noop,
        onNote: noop,
      }),
    ),
  );

test('the name, state, sentence and last opened are one grouped stop', () => {
  const groups = draw(true).filter((e) => e.ui === 'View' && e.props.accessible === true);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].props.accessibilityLabel, 'Sleep debt, on. A made-up sentence. Not opened yet');
});

test('the switch speaks its own name and what turning off clears; its visible label is hidden (Sleep debt keeps the need, #4824)', () => {
  const [row] = draw(false).filter((e) => e.ui === 'SwitchRow');
  assert.equal(row.props.label, 'Try Sleep debt');
  assert.equal(row.props.labelHidden, true);
  assert.equal(row.props.hint, 'Turning this off keeps your sleep need and pauses on this phone. Only “Delete my sleep need” removes them.');
});

test('the on/off words and the off note are not read a second time', () => {
  const text = draw(false).filter((e) => e.ui === 'AppText' && e.props.importantForAccessibility === 'no-hide-descendants');
  assert.equal(text.length, 2);
});

test('the Open button is drawn only while on', () => {
  assert.equal(draw(false).filter((e) => e.ui === 'AppButton').length, 0);
  assert.equal(draw(true).filter((e) => e.ui === 'AppButton').length, 1);
});
