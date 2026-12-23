import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4995 item 3: "Create one in Programs, then come back" had no way to get to Programs.
const stubs = here('./trials-trainer-stubs.ts');
const src = (file: string) => here(`../../src/features/${file}`);
const dom = await loadDom([{ from: src('trials/components/SendProgram.tsx'), to: stubs, specifiers: ['../../../shared/ui', '../../../shared/theme/ThemeProvider'] }]);
const { PickProgram } = await import('../src/features/trials/components/SendProgram.tsx');

let opened = 0;
const openPrograms = () => void (opened += 1);
beforeEach(async () => {
  await dom.act(async () => dom.root.render(null));
  opened = 0;
});
after(async () => dom.act(async () => dom.root.render(null)));

test('sending a program, with no programs of your own: a button to Programs', async () => {
  await dom.act(async () => dom.root.render(dom.h(PickProgram, { programs: [], onPick: () => {}, openPrograms })));
  await dom.click('Open Programs');
  assert.equal(opened, 1);
});
