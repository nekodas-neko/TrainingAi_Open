import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { dom, groups, leave, newPhone, text } from './fixtures/trials-hub-screen-4925.ts';
import { here } from './fixtures/dom-harness.ts';
import { HUB_KEY } from '../src/features/trials/data/hub-memory.ts';
import { holdTrialState, readTrialState, trialsAccountKey } from '../src/features/trials/data/trial-state.ts';

// #4925: the first visit of a run comes from More, which already holds the switches. It must paint at once.
const { TrialsScreen } = await import(here('../../src/features/trials/screens/TrialsScreen.tsx'));
const hubHook = await import(here('../../src/features/trials/data/useTrialsHub.ts'));
const reactDom = 'react-dom';
const { flushSync } = (await import(reactDom)) as { flushSync: (fn: () => void) => void };
// Stands in for More: it reads for the hub what More reads.
const usePreload: () => void = hubHook.usePreloadTrialsHub ?? (() => {});
function More() {
  usePreload();
  return null;
}

test('coming from More, the first visit of a run paints the remembered groups with no skeleton', async () => {
  const storage = await newPhone();
  await storage.set(HUB_KEY, JSON.stringify({ open: ['food'], seen: null }));
  holdTrialState(trialsAccountKey('https://example.com', 'one'), await readTrialState(storage));
  await dom.act(async () => {
    dom.root.render(dom.h(More));
    await dom.wait(20);
  });
  flushSync(() => dom.root.render(dom.h(TrialsScreen, { onBack: () => {}, openAccount: () => {}, openTrial: () => {} })));
  assert.equal(!!(globalThis as any).document.querySelector('[data-ui="Skeleton"]'), false, 'a skeleton was drawn');
  assert.equal(groups().length, 7);
  assert.match(text(), /Food/);
  assert.equal((globalThis as any).document.querySelectorAll('[aria-expanded="true"]').length, 1);
  await leave();
});

test('More reads the hub’s memory beside the switches', () => {
  const more = readFileSync(new URL('../src/features/settings/screens/MoreScreen.tsx', import.meta.url), 'utf8');
  assert.match(more, /useTrials\(sameOnCount\)\.state;\n\s*usePreloadTrialsHub\(\);/);
});
