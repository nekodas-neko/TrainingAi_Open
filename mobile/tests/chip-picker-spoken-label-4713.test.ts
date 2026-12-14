import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import * as React from 'react';
import { createElement, type ReactElement } from 'react';

// #4713: the Trials hub has twenty "Keep" / "Drop" chips; each must be spoken with its trial name.
(globalThis as { React?: unknown }).React = React;
const file = new URL('../src/shared/ui/ChipPicker.tsx', import.meta.url).href;
const stubs = new URL('./fixtures/props-stubs.ts', import.meta.url).href;
const stubbed = new Set(['react-native', '../../integrations/feedback/haptics', './AppText', './Stack', '../theme/ThemeProvider']);
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === file && stubbed.has(specifier)) {
      return { url: stubs, shortCircuit: true };
    }
    return next(specifier, context);
  },
});
const server = 'react-dom/server';
const { renderToStaticMarkup } = (await import(server)) as {
  renderToStaticMarkup: (element: ReactElement) => string;
};
const { ChipPicker } = await import(file);
const { drawn } = await import('./fixtures/props-stubs.ts');

const chips = (value: string | null, clearable = true) =>
  drawn(
    renderToStaticMarkup(
      createElement(ChipPicker, {
        label: 'Verdict on Sample',
        value,
        clearable,
        onChange: () => {},
        options: [
          { label: 'Keep', value: 'keep', accessibilityLabel: 'Keep Sample' },
          { label: 'Drop', value: 'drop' },
        ],
      }),
    ),
  ).filter((e) => e.ui === 'Pressable');

test('a chip with a spoken label is announced with it; one without falls back to its text', () => {
  const [keep, drop] = chips(null);
  assert.equal(keep.props.accessibilityLabel, 'Keep Sample');
  assert.equal(drop.props.accessibilityLabel, 'Drop');
});

test('the selected chip says a second tap clears it; the others say nothing', () => {
  const [keep, drop] = chips('keep');
  assert.equal(keep.props.accessibilityHint, 'Double tap again to clear');
  assert.equal(drop.props.accessibilityHint, undefined);
});

test('a picker that does not clear says nothing about clearing', () => {
  const [keep] = chips('keep', false);
  assert.equal(keep.props.accessibilityHint, undefined);
});
