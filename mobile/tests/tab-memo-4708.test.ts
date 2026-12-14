import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { loadDom } from './fixtures/dom-harness.ts';

// #4708 item 8: a shell render that changes nothing must not re-render the tab screens or the
// readers of the workout context, and a real change must still reach them.
const dom = await loadDom([]);
const { WorkoutCatalogProvider, useWorkoutContext } = await import(
  '../src/features/workouts/WorkoutProvider.tsx'
);
const { memo, useState } = await import('react');

let tick: () => void = () => {};
let renders = { reader: 0, screen: 0 };
const Reader = memo(function Reader() {
  useWorkoutContext();
  renders.reader++;
  return null;
});
const Screen = memo(function Screen(_: { open: () => void }) {
  renders.screen++;
  return null;
});
const open = () => {};
function Shell() {
  const [, set] = useState(0);
  tick = () => set((n) => n + 1);
  return dom.h(
    WorkoutCatalogProvider,
    { controller: null, timezone: 'Australia/Brisbane' },
    dom.h(Reader),
    dom.h(Screen, { open }),
  );
}

test('a shell render with unchanged inputs re-renders neither the context readers nor a memoised screen', async () => {
  await dom.act(async () => dom.root.render(dom.h(Shell)));
  const before = { ...renders };
  await dom.act(async () => tick());
  await dom.act(async () => tick());
  assert.equal(renders.reader, before.reader, 'context reader skipped the shell renders');
  assert.equal(renders.screen, before.screen, 'memoised screen skipped them');
});

test('a changed timezone still reaches the workout context readers', async () => {
  const before = renders.reader;
  await dom.act(async () =>
    dom.root.render(
      dom.h(WorkoutCatalogProvider, { controller: null, timezone: 'Australia/Perth' }, dom.h(Reader)),
    ),
  );
  assert.ok(renders.reader > before, 'reader re-rendered for a new timezone');
});

test('the five tab screens are memoised and the account value is memoised', () => {
  const read = (p: string) => readFileSync(new URL(`../src/features/${p}`, import.meta.url), 'utf8');
  for (const [file, name] of [
    ['home/screens/HomeScreen.tsx', 'HomeScreen'],
    ['health/screens/HealthScreen.tsx', 'HealthScreen'],
    ['workouts/screens/WorkoutScreen.tsx', 'WorkoutScreen'],
    ['nutrition/screens/NutritionScreen.tsx', 'NutritionScreen'],
    ['settings/screens/MoreScreen.tsx', 'MoreScreen'],
  ]) {
    assert.match(read(file), new RegExp(`export const ${name} = memo\\(`), `${name} is memoised`);
  }
  assert.match(read('account/useAccount.ts'), /return useMemo\(/);
});

after(async () => {
  await dom.act(async () => dom.root.render(null));
});
