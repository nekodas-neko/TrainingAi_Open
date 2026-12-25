import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { redirects } from './fixtures/factor-cases-4146.ts';

// #4146: the score screen remembers its open factors against the account and the day it shows.
const screenFile = here('../../src/features/health/screens/HealthDetailScreen.tsx');
const imported = [
  ...readFileSync(new URL('../src/features/health/screens/HealthDetailScreen.tsx', import.meta.url), 'utf8')
    .matchAll(/from '(\.[^']+)'/g),
].map((m) => m[1]);
const dom = await loadDom([
  {
    from: screenFile,
    to: here('./health-detail-screen-stubs.ts'),
    // Everything but the factor card, which runs for real.
    specifiers: imported.filter((specifier) => specifier !== '../components/ContributorCard'),
  },
  ...redirects,
]);
const { HealthDetailScreen } = await import('../src/features/health/screens/HealthDetailScreen.tsx');
const { state } = await import('./fixtures/health-detail-screen-stubs.ts');
after(async () => dom.act(async () => dom.root.render(null)));

const account = () => ({ refresh: async () => {} });
let drawn = 0;
/** Opens the Sleep screen afresh. */
async function open(today: string, store: object) {
  state.today = today;
  state.store = store;
  state.data = { sleepScore: 70, sleepContributors: { deep_sleep: 81, rem_sleep: 44 } };
  await dom.act(async () =>
    dom.root.render(dom.h(HealthDetailScreen, { key: drawn++, detail: 'sleep', onBack: () => {} })),
  );
}
const rows = () => [...document.querySelectorAll<HTMLButtonElement>('button[aria-label^=Explain]')];
const openRows = () => rows().flatMap((row, at) => (row.getAttribute('aria-expanded') === 'true' ? [at] : []));
/** Closes the weakest, which opened by itself, and opens the other. */
const swap = async () => {
  for (const at of [0, 1]) await dom.act(async () => rows()[at].click());
};

test('the same account and day find what was left open', async () => {
  const mine = account();
  await open('2026-11-08', mine);
  assert.deepEqual(openRows(), [0]);
  await swap();
  await open('2026-11-08', mine);
  assert.deepEqual(openRows(), [1]);
});

test('another day starts again', async () => {
  const mine = account();
  await open('2026-11-08', mine);
  await swap();
  await open('2026-11-09', mine);
  assert.deepEqual(openRows(), [0]);
});

test('another account starts again', async () => {
  await open('2026-11-08', account());
  await swap();
  await open('2026-11-08', account());
  assert.deepEqual(openRows(), [0]);
});
