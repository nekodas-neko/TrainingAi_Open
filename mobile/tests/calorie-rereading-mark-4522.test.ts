// #4522 option 2: a spinner beside the figure, no words, said once to a screen reader.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

const stubs = here('./rereading-stubs-4522.ts');
const ui = (name: string) => here(`../../src/shared/ui/${name}`);
const dom = await loadDom(
  [ui('StatusIndicator.tsx'), ui('RereadingSpinner.tsx'), ui('rereading.ts')].map((from) => ({
    from,
    to: stubs,
    specifiers: ['react-native', '../theme/ThemeProvider', './LoadingIndicator', './IconButton',
      './AppButton', './AppText', './Sheet', './Pressable'],
  })),
);
const { StatusIndicator } = await import(ui('StatusIndicator.tsx'));
const { RereadingSpinner } = await import(ui('RereadingSpinner.tsx'));
const { world } = await import('./fixtures/rereading-stubs-4522.ts');
const page = () => document.getElementById('root')!;
const show = (...elements: unknown[]) =>
  dom.act(async () => {
    dom.root.render(dom.h('div', null, ...elements));
    await dom.wait(0);
  });
const card = (props: object) => dom.h(StatusIndicator, { key: 'card', label: 'Calorie budget', ...props });
const home = (episode: number | null) => dom.h(RereadingSpinner, { key: 'home', episode });

test('the card mark is a spinner that opens to the reason', async () => {
  await show(card({ rereading: 1 }));
  const button = page().querySelector('button')!;
  assert.equal(button.getAttribute('aria-label'), 'Calorie budget: Being read again');
  assert.equal(button.textContent, 'spinner');
  await dom.act(async () => button.click());
  assert.match(page().textContent!, /could not be read\. It is being read again/);
});

test('a failed read keeps its own icon', async () => {
  await show(card({ rereading: 1, error: 'Offline' }));
  assert.equal(page().querySelector('button')!.getAttribute('aria-label'), 'Calorie budget unavailable');
});

test('Home holds the place, and shows the spinner only while there is something to read again', async () => {
  await show(home(null));
  assert.equal(page().querySelectorAll('[data-slot]').length, 1);
  assert.doesNotMatch(page().textContent!, /spinner/);
  await show(home(2));
  assert.equal(page().querySelectorAll('[data-slot]').length, 1);
  assert.equal(page().textContent, 'spinner');
});

test('two marks over one episode are said once; a new episode is said again', async () => {
  world.said.length = 0;
  await show(card({ rereading: 3 }), home(3));
  await show(card({ rereading: 3 }), home(3));
  await show(home(3));
  assert.deepEqual(world.said, ['Being read again']);
  await show(home(null));
  await show(home(4));
  assert.equal(world.said.length, 2);
});

test('going back and forth between two marked days says each once', async () => {
  world.said.length = 0;
  for (const episode of [11, 12, 11, 12, 11]) await show(card({ rereading: episode }));
  assert.equal(world.said.length, 2);
});

test('both cards pass the data layer’s mark on', () => {
  const read = (path: string) => readFileSync(new URL(`../src/features/${path}`, import.meta.url), 'utf8');
  assert.match(read('nutrition/components/NutritionEnergyCard.tsx'), /rereading=\{data \? state\.rereading : null\}/);
  assert.match(read('home/components/HomeWidgets.tsx'), /<RereadingSpinner episode=\{energy\?\.rereading\} \/>/);
});
