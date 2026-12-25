import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { loadDom } from './fixtures/dom-harness.ts';
import { activity, heart, readiness, redirects, sleep } from './fixtures/factor-cases-4146.ts';
import { jumps } from './fixtures/contributor-card-stubs.ts';

// #4146: a factor's text opens under its own row instead of standing in a card below the list.
const dom = await loadDom(redirects);
const { ContributorCard } = await import('../src/features/health/components/ContributorCard.tsx');
const { HeartFactors } = await import('../src/features/health/components/HeartDetails.tsx');
const before = JSON.parse(
  await readFile(new URL('./fixtures/factor-texts-before-4146.json', import.meta.url), 'utf8'),
) as Record<string, Record<string, string>>;
const root = () => (globalThis as unknown as { document: Document }).document.getElementById('root')!;
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

let drawn = 0;
/** A fresh mount each time, as leaving the screen and coming back is. */
async function draw(element: unknown) {
  await dom.act(async () => dom.root.render(dom.h('div', { key: drawn++ }, element)));
}
const rows = () => [...root().querySelectorAll('button')];
const label = (row: Element) => row.getAttribute('aria-label')!.replace(/^Explain |, (learning|no data)$/g, '');
const openNames = () =>
  rows()
    .filter((row) => row.getAttribute('aria-expanded') === 'true')
    .map(label);
const panels = () => [...root().querySelectorAll('[data-testid^=factor-panel-]')];
const tap = (name: string) =>
  dom.act(async () => void (rows().find((row) => label(row) === name) as HTMLButtonElement).click());

for (const [screen, element] of [
  ['readiness', dom.h(ContributorCard, readiness)],
  ['sleep', dom.h(ContributorCard, sleep)],
  ['activity', dom.h(ContributorCard, activity)],
  ['heart-rate', dom.h(HeartFactors, { data: heart })],
] as const) {
  test(`${screen}: every factor opens, under its row, the text its card held`, async () => {
    await draw(element);
    assert.deepEqual(rows().map(label).sort(), Object.keys(before[screen]).sort());
    for (const row of rows())
      if (row.getAttribute('aria-expanded') !== 'true') await tap(label(row));
    assert.equal(panels().length, rows().length, 'several stay open at once');
    for (const row of rows()) {
      const panel = row.nextElementSibling!;
      assert.equal(panel.textContent, before[screen][label(row)], label(row));
    }
    assert.match(root().textContent!, /Tap a factor to see what it means\./);
  });
}

const card = (contributors: Record<string, number | null>, extra: object = {}) =>
  dom.h(ContributorCard, { title: 'Sleep Contributors', contributors, ...extra });

test('the weakest scored factor opens by itself, the first of a tie', async () => {
  await draw(card({ deep_sleep: 81, rem_sleep: 44, restfulness: 44, timing: 72 }));
  assert.deepEqual(openNames(), [label(rows()[0])]);
  assert.equal(panels().length, 1);
  assert.equal(panels()[0].getAttribute('data-testid'), 'factor-panel-rem_sleep');
});

test('a learning factor is never the one opened', async () => {
  await draw(dom.h(ContributorCard, readiness));
  const weakestScored = panels()[0].getAttribute('data-testid');
  assert.notEqual(weakestScored, 'factor-panel-hrvBalance', 'learning, though lower than some');
  assert.equal(openNames().length, 1);
  await draw(
    dom.h(ContributorCard, {
      title: 'What goes into this score',
      weights: { hrvBalance: 0.5, sleepBalance: 0.5 },
      contributors: { hrvBalance: 10, sleepBalance: null },
      provisional: ['hrvBalance', 'sleepBalance'],
      cases: { hrvBalance: { gap: 'awaiting_baseline' } },
    }),
  );
  assert.deepEqual(openNames(), []);
  assert.equal(panels().length, 0);
});

test('a day keeps what was left open, and another day starts again', async () => {
  const account = {};
  const scores = { deep_sleep: 81, rem_sleep: 44 };
  const day = (date: string) => card(scores, { memory: { account, day: `sleep:${date}` } });
  await draw(day('2026-11-08'));
  const [weakest, other] = rows().map(label);
  jumps.length = 0;
  await tap(weakest);
  assert.equal(jumps.length, 0, 'closing does not scroll');
  await tap(other);
  assert.equal(jumps.length, 1, 'opening brings the factor into view');
  await draw(day('2026-11-08'));
  assert.deepEqual(openNames(), [other]);
  await draw(day('2026-11-09'));
  assert.deepEqual(openNames(), [weakest]);
});
