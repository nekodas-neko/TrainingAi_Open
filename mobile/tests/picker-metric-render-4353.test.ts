import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import * as React from 'react';
import { createElement, type ReactElement } from 'react';

// #4353 round 1: Picker and MetricTile, rendered. The real components run with their children
// swapped for stubs that print the props they receive (fixtures/props-stubs.ts), so the test sees
// what is wired to TalkBack, not just what the pure helpers return.
(globalThis as { React?: unknown }).React = React;
const picker = new URL('../src/shared/ui/Picker.tsx', import.meta.url).href;
const pickerField = new URL('../src/shared/ui/PickerField.tsx', import.meta.url).href;
const tile = new URL('../src/shared/ui/MetricTile.tsx', import.meta.url).href;
const stubs = new URL('./fixtures/props-stubs.ts', import.meta.url).href;
const stubbed = new Set([
  'react-native',
  './AppButton',
  './ListRow',
  './Sheet',
  './TextField',
  './Stack',
  './AppText',
  './Card',
  './Icon',
  './Pressable',
  '../theme/ThemeProvider',
]);
registerHooks({
  resolve(specifier, context, next) {
    if ((context.parentURL === picker || context.parentURL === pickerField || context.parentURL === tile) && stubbed.has(specifier)) {
      return { url: stubs, shortCircuit: true };
    }
    return next(specifier, context);
  },
});
const server = 'react-dom/server';
const { renderToStaticMarkup } = (await import(server)) as {
  renderToStaticMarkup: (element: ReactElement) => string;
};
const { Picker } = await import(picker);
const { MetricTile } = await import(tile);
const { drawn } = await import('./fixtures/props-stubs.ts');

const options = [
  { value: 'cut', label: 'Cut' },
  { value: 'bulk', label: 'Bulk', subtitle: 'Gain slowly' },
];
const render = (element: ReactElement) => drawn(renderToStaticMarkup(element));

test('Picker: the field speaks "label, value"', () => {
  const [button] = render(
    createElement(Picker, { label: 'Fitness goal', value: 'cut', options, onChange: () => {} }),
  ).filter((e) => e.ui === 'Pressable');
  assert.equal(button.props.accessibilityLabel, 'Fitness goal, Cut');
});

test('Picker: an unset value speaks "Choose"', () => {
  const [button] = render(
    createElement(Picker, { label: 'Fitness goal', value: '', options, onChange: () => {} }),
  ).filter((e) => e.ui === 'Pressable');
  assert.equal(button.props.accessibilityLabel, 'Fitness goal, Choose');
});

test('Picker: the chosen option row is checked, the others are not, and the label has no tick', () => {
  const rows = render(
    createElement(Picker, { label: 'Fitness goal', value: 'bulk', options, onChange: () => {} }),
  ).filter((e) => e.ui === 'ListRow');
  assert.deepEqual(
    rows.map((r) => [r.props.accessibilityLabel, r.props.checked]),
    [
      ['Cut', false],
      ['Bulk, Gain slowly', true],
    ],
  );
});

test('MetricTile: one accessible element carries the spoken label', () => {
  const elements = render(
    createElement(MetricTile, { label: 'Resting HR', value: '52', unit: 'bpm' }),
  );
  const accessible = elements.filter((e) => e.props.accessible === true);
  assert.equal(accessible.length, 1);
  assert.match(String(accessible[0].props.accessibilityLabel), /Resting HR.*52.*bpm/);
});

test('MetricTile: a null value says "no reading"', () => {
  for (const variant of [{}, { compact: true }, { stat: true }, { figure: true }]) {
    const [accessible] = render(
      createElement(MetricTile, { label: 'Resting HR', value: null, ...variant }),
    ).filter((e) => e.props.accessible === true);
    assert.match(String(accessible.props.accessibilityLabel), /no reading/);
  }
});
