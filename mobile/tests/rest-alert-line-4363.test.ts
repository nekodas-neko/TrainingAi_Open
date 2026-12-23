import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4363 choice 5: one line about alerts in a running workout, before Android's own prompt.
const line = here('../../src/features/workouts/components/RestAlertLine.tsx');
const stubs = here('./rest-alert-stubs-4363.ts');
const dom = await loadDom([
  {
    from: line,
    to: stubs,
    specifiers: ['react-native', '../../../shared/ui', '../../../core/storage/StorageProvider',
      '../../../integrations/notifications/platform', '../../../core/reporting/index.ts',
      '../../platform/PlatformProvider'],
  },
]);
const { RestAlertLine } = await import(line);
const { world } = await import('./fixtures/rest-alert-stubs-4363.ts');
const text = () => document.getElementById('root')!.textContent ?? '';
const words = 'Allow alerts so your rest timer can sound with the phone locked';

// A new mount is what a restart of the app looks like to the line: only the phone's storage is kept.
async function show() {
  await dom.act(async () => {
    dom.root.render(dom.h(RestAlertLine, { key: Math.random() }));
    await dom.wait(0);
  });
}
const fresh = () => Object.assign(world, { disk: new Map(), allowed: false, askable: true, prompt: 'allow', asked: 0 });

test('shown when not allowed and askable, without asking the system', async () => {
  fresh();
  await show();
  assert.ok(text().includes(words));
  assert.equal(world.asked, 0);
  for (const state of [{ allowed: true }, { askable: false }]) {
    fresh();
    Object.assign(world, state);
    await show();
    assert.equal(text(), '', JSON.stringify(state));
  }
});

test('Not now is remembered after a restart and asks nothing', async () => {
  fresh();
  await show();
  await dom.click('Not now');
  assert.equal(text(), '');
  await show();
  assert.equal(text(), '');
  assert.equal(world.asked, 0);
});

test('Allow asks once, and either answer is the end of the line', async () => {
  for (const prompt of ['allow', 'refuse'] as const) {
    fresh();
    world.prompt = prompt;
    await show();
    await dom.click('Allow');
    assert.equal(world.asked, 1);
    assert.equal(text(), '', prompt);
    await show();
    assert.equal(text(), '', prompt);
  }
});

test('killed with the prompt open, the line is there again', async () => {
  fresh();
  world.prompt = 'never';
  await show();
  await dom.click('Allow');
  await show();
  assert.ok(text().includes(words));
});

test('the workout screen draws the line, and no workout or rest asks by itself', () => {
  const read = (file: string) => readFileSync(new URL(`../src/features/${file}`, import.meta.url), 'utf8');
  assert.match(read('workouts/screens/GuidedWorkoutScreen.tsx'), /<RestAlertLine \/>/);
  assert.doesNotMatch(read('workouts/status/WorkoutStatusSync.tsx'), /alertPermission/);
  // The one request left on a timer is the guided walk and test cue.
  const provider = read('platform/PlatformProvider.tsx');
  assert.equal(provider.match(/void alertPermission\(true\)/g)?.length, 1);
  assert.doesNotMatch(provider, /requestedRestPermission/);
});
