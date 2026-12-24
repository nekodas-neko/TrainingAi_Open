import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as React from 'react';
import { createElement, type ReactElement } from 'react';

// #4349 choice 1: a picker looks like a picker and an expander like an expander.
(globalThis as { React?: unknown }).React = React;
const field = new URL('../src/shared/ui/PickerField.tsx', import.meta.url).href;
const row = new URL('../src/shared/ui/ExpanderRow.tsx', import.meta.url).href;
const stubs = new URL('./fixtures/props-stubs.ts', import.meta.url).href;
const arrow = 'data:text/javascript,import{createElement as h}from"react";export const DisclosureIcon=(p)=>h("div",{"data-ui":"DisclosureIcon","data-props":JSON.stringify(p)});';
const stubbed = new Set(['react-native', './AppText', './Icon', './Pressable', './Stack', '../theme/ThemeProvider']);
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === field || context.parentURL === row) {
      if (specifier === './DisclosureIcon') return { url: arrow, shortCircuit: true };
      if (stubbed.has(specifier)) return { url: stubs, shortCircuit: true };
    }
    if (specifier === 'react') return next(specifier, { ...context, parentURL: import.meta.url });
    return next(specifier, context);
  },
});
const server = 'react-dom/server';
const { renderToStaticMarkup } = (await import(server)) as {
  renderToStaticMarkup: (element: ReactElement) => string;
};
const load = async () => ({
  PickerField: (await import(field)).PickerField,
  ExpanderRow: (await import(row)).ExpanderRow,
  drawn: (await import('./fixtures/props-stubs.ts')).drawn,
});

test('a picker is a label, then one field: the value and a chevron, spoken once', async () => {
  const { PickerField, drawn } = await load();
  const elements = drawn(
    renderToStaticMarkup(createElement(PickerField, { label: 'Fitness goal', value: 'Not set', onPress: () => {} })),
  );
  const [label, value] = elements.filter((e) => e.ui === 'AppText');
  assert.equal(label!.props.accessibilityElementsHidden, true);
  assert.equal(label!.props.importantForAccessibility, 'no-hide-descendants');
  assert.equal(value!.props.tone, 'muted');
  const press = elements.findIndex((e) => e.ui === 'Pressable');
  assert.equal(elements[press]!.props.accessibilityRole, 'button');
  assert.equal(elements[press]!.props.accessibilityLabel, 'Fitness goal, Not set');
  assert.deepEqual(elements.slice(press + 1).map((e) => e.ui), ['AppText', 'Icon']);
});

test('a chosen value is not muted', async () => {
  const { PickerField, drawn } = await load();
  const elements = drawn(
    renderToStaticMarkup(createElement(PickerField, { label: 'Goal', value: 'Strength', onPress: () => {} })),
  );
  assert.equal(elements.filter((e) => e.ui === 'AppText')[1]!.props.tone, 'text');
});

test('an expander says whether it is open and carries the turning chevron', async () => {
  const { ExpanderRow, drawn } = await load();
  for (const expanded of [false, true]) {
    const elements = drawn(
      renderToStaticMarkup(createElement(ExpanderRow, { title: 'Show planned meals', expanded, onPress: () => {} })),
    );
    const press = elements.find((e) => e.ui === 'Pressable')!;
    assert.deepEqual(press.props.accessibilityState, { expanded, disabled: false });
    assert.equal(elements.find((e) => e.ui === 'DisclosureIcon')!.props.expanded, expanded);
  }
});

const src = fileURLToPath(new URL('../src', import.meta.url));
function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.name === '__check_fixture__'
      ? []
      : entry.isDirectory()
        ? files(join(dir, entry.name))
        : entry.name.endsWith('.tsx') ? [join(dir, entry.name)] : [],
  );
}

test('no action button stands in for an expander', () => {
  const offenders = files(src).filter((file) =>
    /<AppButton(?:(?!\/>)[\s\S])*?accessibilityState=\{\{ expanded/.test(readFileSync(file, 'utf8')),
  );
  assert.deepEqual(offenders, []);
});

test('every picker draws the shared field', () => {
  for (const path of [
    'shared/ui/Picker.tsx',
    'shared/ui/DateField.tsx',
    'shared/ui/TimeField.tsx',
    'features/programs/SessionIconPicker.tsx',
    'features/programs/SessionEditor.tsx',
    'features/platform/components/IntegrationSettings.tsx',
  ]) {
    assert.match(readFileSync(join(src, path), 'utf8'), /<PickerField\b/, path);
  }
});

test('a picker that is reading its choices shows a spinner, as the calendar button did', () => {
  const field = readFileSync(new URL('../src/shared/ui/PickerField.tsx', import.meta.url), 'utf8');
  assert.match(field, /busy \? \(\s*<ActivityIndicator/);
  assert.match(field, /disabled: disabled \|\| busy, busy/);
  const settings = readFileSync(new URL('../src/features/platform/components/IntegrationSettings.tsx', import.meta.url), 'utf8');
  assert.match(settings, /label="Workout calendar"[\s\S]{0,400}?busy=\{busy\}/);
});

test('the session icon field is as narrow as the button was, so the name field keeps its width', () => {
  const editor = readFileSync(new URL('../src/features/programs/SessionEditor.tsx', import.meta.url), 'utf8');
  assert.match(editor, /width: theme\.sizes\.touchTarget \* 2 \}\}>\s*<SessionIconPicker/);
  const picker = readFileSync(new URL('../src/features/programs/SessionIconPicker.tsx', import.meta.url), 'utf8');
  assert.match(picker, /icon=\{storedIconName\(value\) \?\? 'workout'\}/);
});
