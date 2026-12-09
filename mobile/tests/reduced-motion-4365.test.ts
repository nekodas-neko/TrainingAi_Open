import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, test } from 'node:test';
import { createElement } from 'react';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4365: every user of useReducedMotion shares one native read and one listener, and a change in
// the system setting still reaches all of them.
const hook = here('../../src/shared/ui/useReducedMotion.ts');
const native = {
  reads: 0,
  listeners: [] as ((value: boolean) => void)[],
  enabled: false,
};
const dom = await loadDom([]);
(globalThis as any).__accessibility = {
  addEventListener: (_: string, fn: (value: boolean) => void) => {
    native.listeners.push(fn);
    return { remove: () => {} };
  },
  isReduceMotionEnabled: async () => {
    native.reads++;
    return native.enabled;
  },
};
const stub = `data:text/javascript,${encodeURIComponent('export const AccessibilityInfo = globalThis.__accessibility;')}`;
// Registered after the harness's hook, so it answers first.
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'react-native' && context.parentURL === hook)
      return { url: stub, shortCircuit: true };
    return next(specifier, context);
  },
});
const { useReducedMotion } = await import(hook);

const seen: boolean[] = [];
function User({ at }: { at: number }) {
  seen[at] = useReducedMotion();
  return null;
}
const eight = () =>
  dom.h('div', null, ...Array.from({ length: 8 }, (_, i) => dom.h(User, { at: i, key: i })));

test('eight mounted users make one native read and add one listener', async () => {
  native.enabled = true;
  await dom.act(async () => dom.root.render(eight()));
  await dom.act(async () => dom.wait(20));
  assert.equal(native.reads, 1);
  assert.equal(native.listeners.length, 1);
  assert.deepEqual(seen, Array(8).fill(true));
});

test('a change in the system setting reaches all eight', async () => {
  await dom.act(async () => native.listeners[0](false));
  assert.deepEqual(seen, Array(8).fill(false));
  await dom.act(async () => native.listeners[0](true));
  assert.deepEqual(seen, Array(8).fill(true));
});

test('a user mounted later starts from the real value, not the default', async () => {
  await dom.act(async () => native.listeners[0](false));
  const firstFrame: boolean[] = [];
  function Late() {
    firstFrame.push(useReducedMotion());
    return null;
  }
  await dom.act(async () => dom.root.render(dom.h('div', null, eight(), createElement(Late))));
  assert.equal(firstFrame[0], false);
  assert.equal(native.reads, 1, 'still one read');
});

after(async () => {
  await dom.act(async () => dom.root.render(null));
});
