import assert from 'node:assert/strict';
import { test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// WidgetSync's memos take the nights, the intake inputs and the snapshot through useKeyedValue, so
// a render that rebuilds them with the same keys must hand back the same object, and a changed key
// must hand back the new one. This tests useKeyedValue alone under react-dom. That WidgetSync itself
// writes no widget twice rests on its write effect's identity guard, which no test drives.
const dom = await loadDom([]);
const { useKeyedValue } = await import(here('../../src/features/widgets/keyed-value.ts'));

let seen: unknown[] = [];
function Probe({ value, keys }: { value: object; keys: unknown[] }) {
  seen.push(useKeyedValue(value, keys));
  return null;
}
const render = (value: object, keys: unknown[]) =>
  dom.act(async () => dom.root.render(dom.h(Probe, { value, keys })));

test('a rebuilt value with unchanged keys keeps the first object', async () => {
  seen = [];
  const first = { n: 1 };
  await render(first, ['a', 1]);
  await render({ n: 1 }, ['a', 1]);
  await render({ n: 2 }, ['a', 1]);
  assert.equal(seen.length >= 3, true);
  assert.ok(seen.every((value) => value === first));
});

test('a changed key takes the current value, and keeps it until the next change', async () => {
  seen = [];
  const next = { n: 3 };
  await render(next, ['a', 2]);
  await render({ n: 4 }, ['a', 2]);
  assert.ok(seen.every((value) => value === next));
});

test('a key list of a different length counts as a change', async () => {
  seen = [];
  const longer = { n: 5 };
  await render(longer, ['a', 2, 'b']);
  assert.equal(seen.at(-1), longer);
});
