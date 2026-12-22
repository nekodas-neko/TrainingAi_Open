import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4365: the retained tab screens get the same functions on every render of the app shell, and each
// still calls the latest version of what it was given (a closure over fresh state does not go stale).
const hook = here('../../src/app/navigation/useStableCallbacks.ts');
const dom = await loadDom([]);
const { useStableCallbacks } = await import(hook);

const seen: { nav: { open: (id: string) => unknown; close: () => unknown }[] } = { nav: [] };
function Shell({ account }: { account: string }) {
  const nav = useStableCallbacks({
    open: (id: string) => `${account}:${id}`,
    close: () => account,
  });
  seen.nav.push(nav);
  return null;
}

test('identical functions across renders that call the latest closure', async () => {
  await dom.act(async () => dom.root.render(dom.h(Shell, { account: 'a' })));
  await dom.act(async () => dom.root.render(dom.h(Shell, { account: 'b' })));
  const [first, second] = seen.nav.slice(-2);
  assert.equal(first, second, 'one object');
  assert.equal(first.open, second.open);
  assert.equal(second.open('x'), 'b:x', 'reads the account from the latest render');
  assert.equal(second.close(), 'b');
});

after(async () => {
  await dom.act(async () => dom.root.render(null));
});
