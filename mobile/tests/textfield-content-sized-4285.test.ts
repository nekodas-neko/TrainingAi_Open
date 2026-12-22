import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { createElement, type ReactElement } from 'react';

// #4285: TextField's container was `flex: 1`. In a column as tall as its content that is a height
// of zero on native (Yoga), so the field paints over what sits below it. The default is now
// content-sized; a field beside others in a row passes `{ flex: 1 }`. react-dom/server does no
// layout, so this reads the resolved container styles.
const dir = (path: string) => new URL(path, import.meta.url).href;
const field = dir('../src/shared/ui/TextField.tsx');
const stubs = dir('./fixtures/textfield-stubs.ts');
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === field && (specifier === 'react-native' || specifier.startsWith('.')))
      return { url: stubs, shortCircuit: true };
    return next(specifier, context);
  },
});
const server = 'react-dom/server';
const { renderToStaticMarkup } = (await import(server)) as { renderToStaticMarkup: (element: ReactElement) => string };
const { TextField } = await import(field);
const { parse, find } = await import(dir('./fixtures/layout-render-stubs.ts'));
type Node = import('./fixtures/layout-render-stubs.ts').Node;

const container = (props: object) => {
  const tree = parse(renderToStaticMarkup(createElement(TextField, { label: 'Title', ...props })));
  return find(tree, (n: Node) => n.ui === 'Stack')[0].style;
};
const grows = (style: Record<string, unknown>) => Number(style.flex ?? 0) > 0 || Number(style.flexGrow ?? 0) > 0;

test('a TextField is content-sized by default, so it cannot collapse in a content-sized column', () => {
  assert.equal(grows(container({})), false);
});

test('a TextField still fills when the caller asks for flex: 1', () => {
  assert.equal(container({ containerStyle: { flex: 1 } }).flex, 1);
});

// Fields that sit beside a button in a row need the width: without flex: 1 the field shrinks to
// its text and the button is left alone.
const rowSites: [string, string][] = [
  ['../src/features/admin/components/AdminInvitesPanel.tsx', 'Invite email'],
  ['../src/features/admin/components/AdminExercisesPanel.tsx', 'Search exercises'],
  ['../src/features/weather/components/WeatherSettings.tsx', 'City or suburb'],
];
for (const [path, label] of rowSites) {
  test(`${label}: the field beside a button takes the row's width`, () => {
    const source = readFileSync(new URL(path, import.meta.url), 'utf8');
    const start = source.indexOf(`label="${label}"`);
    assert.ok(start > 0, 'the field is drawn');
    const props = source.slice(start, source.indexOf('/>', start));
    assert.match(props, /containerStyle=\{\{ flex: 1/);
  });
}
