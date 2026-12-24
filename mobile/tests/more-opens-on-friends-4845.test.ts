import assert from 'node:assert/strict';
import { after, test } from 'node:test';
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
  const moreTab = useMoreTabRequest();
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
