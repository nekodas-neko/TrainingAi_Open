import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { createElement, type ReactElement } from 'react';

// #4273: on the Cycle and Treadmill start screens the title field painted over the note and the
// Start button. TextField is `flex: 1`; in a column as tall as its content that is a height of
// zero. React Native's layout engine cannot run here, so this reads the resolved styles: no box
// between the screen's column and the field may take the leftover height.
const dir = (path: string) => new URL(path, import.meta.url).href;
const screen = dir('../src/features/activities/components/ActivityPreStart.tsx');
const stubs = dir('./fixtures/activity-pre-start-stubs.ts');
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === screen && ['react-native', '../../../shared/ui', '../../../shared/theme/ThemeProvider'].includes(specifier))
      return { url: stubs, shortCircuit: true };
    return next(specifier, context);
  },
});
const server = 'react-dom/server';
const { renderToStaticMarkup } = (await import(server)) as { renderToStaticMarkup: (element: ReactElement) => string };
const { ActivityPreStart } = await import(screen);
const { parse, find } = await import(dir('./fixtures/layout-render-stubs.ts'));
type Node = import('./fixtures/layout-render-stubs.ts').Node;

const cycle = { id: 'cycle', label: 'Cycle', icon: 'Bicycle', isDistanceBased: true };
const treadmill = { id: 'treadmill', label: 'Treadmill walk', icon: 'PersonSimpleWalk', isDistanceBased: false };
const render = (type: object) =>
  parse(
    renderToStaticMarkup(
      createElement(ActivityPreStart, { type, title: '', busy: false, onTitle: () => {}, onStart: () => {} }),
    ),
  );
const grows = (style: Record<string, unknown>) =>
  Number(style.flex ?? 0) > 0 || Number(style.flexGrow ?? 0) > 0;

for (const [name, type] of [['Cycle', cycle], ['Treadmill walk', treadmill]] as const) {
  test(`${name}: the title field is content-sized, so it cannot collapse over the Start button`, () => {
    const tree = render(type);
    const [field] = find(tree, (n: Node) => n.ui === 'TextField');
    assert.ok(field, 'the title field is drawn');
    assert.equal(grows(field.style), false, 'the field container does not grow');
    assert.notEqual(field.style.flex, 1);
  });

  test(`${name}: only the screen's own column fills height; the field, note and Start sit in it`, () => {
    const tree = render(type);
    const [column] = find(tree, (n: Node) => n.ui === 'Stack');
    assert.equal(column.style.flex, 1);
    const growing = find(tree, (n: Node) => n !== column && grows(n.style));
    assert.deepEqual(growing.map((n: Node) => n.ui), []);
  });
}

const text = (node: Node): string => node.text + node.children.map(text).join(' ');
test('the GPS note is drawn for a distance-based type only', () => {
  assert.match(text(render(cycle)), /tracked using GPS/);
  assert.doesNotMatch(text(render(treadmill)), /tracked using GPS/);
});
