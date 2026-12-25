import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { useState } from 'react';
import { loadDom } from './fixtures/dom-harness.ts';

// #4845: "Opens Friends" must land on More's Friends view. More stays mounted, so a link asks it to change
// view. The real hooks the app shell and More use are rendered here in a two-part stand-in for them.
const dom = await loadDom([]);
const { useMoreTab, useMoreTabRequest } = await import('../src/app/navigation/more-tab.ts');
const doc = () => (globalThis as unknown as { document: Document }).document;
const click = (label: string) => dom.act(async () => [...doc().querySelectorAll('button')].find((b) => b.textContent === label)!.click());
const shown = () => doc().getElementById('shown')!.textContent;

function More({ request }: { request: Parameters<typeof useMoreTab>[0] }) {
  const [tab, setTab] = useMoreTab(request);
  return dom.h('div', null, dom.h('span', { id: 'shown' }, tab), dom.h('button', { onClick: () => setTab('profile') }, 'Profile tab'));
}
function Shell() {
  const moreTab = useMoreTabRequest('one');
  return dom.h('div', null, dom.h('button', { onClick: () => moreTab.ask('friends') }, 'Opens Friends'), dom.h(More, { request: moreTab.request }));
}
after(async () => dom.act(async () => dom.root.render(null)));

test('More opens on Setup, and the link lands on the Friends tab', async () => {
  await dom.act(async () => dom.root.render(dom.h(Shell, null)));
  assert.equal(shown(), 'setup', 'no link, no change');
  await click('Opens Friends');
  assert.equal(shown(), 'friends');
});

test('the person can go back to Profile, and the link opens Friends again the next time', async () => {
  await click('Profile tab');
  assert.equal(shown(), 'profile', 'nothing pulls them back to Friends');
  await click('Opens Friends');
  assert.equal(shown(), 'friends');
});

test('with no request More opens on Setup', async () => {
  await dom.act(async () => dom.root.render(dom.h(More, { request: null, key: 'fresh' })));
  assert.equal(shown(), 'setup');
});

// #4146: More is not mounted until its first visit, so an ask usually comes before it exists. Another
// account mounts More again, which opens on Setup whatever was asked before.
function LazyShell({ account }: { account: string }) {
  const moreTab = useMoreTabRequest(account);
  const [visited, setVisited] = useState<string | null>(null);
  const ask = (tab: 'profile' | 'friends') => () => {
    moreTab.ask(tab);
    setVisited(account);
  };
  return dom.h(
    'div',
    null,
    dom.h('button', { onClick: ask('profile') }, 'Profile link'),
    dom.h('button', { onClick: ask('friends') }, 'Friends link'),
    dom.h('button', { onClick: () => setVisited(account) }, 'More tab'),
    visited !== null && dom.h(More, { key: account, request: moreTab.request }),
  );
}
const lazy = async (key: string, account = 'one') =>
  dom.act(async () => dom.root.render(dom.h(LazyShell, { key, account })));

for (const [link, view] of [['Profile link', 'profile'], ['Friends link', 'friends']] as const) {
  test(`${link} pressed before More was ever opened lands on ${view}, again the second time`, async () => {
    await lazy(link);
    await click(link);
    assert.equal(shown(), view);
    await click('Profile tab');
    await click(link);
    assert.equal(shown(), view);
  });
}

test('after an account change More opens on Setup, not on the last request', async () => {
  await lazy('accounts');
  await click('Friends link');
  assert.equal(shown(), 'friends');
  await lazy('accounts', 'two');
  assert.equal(shown(), 'setup');
  await click('Profile link');
  assert.equal(shown(), 'profile', 'an ask under the new account works');
  await lazy('accounts', 'one');
  assert.equal(shown(), 'setup', 'the first account’s old ask does not come back');
});
