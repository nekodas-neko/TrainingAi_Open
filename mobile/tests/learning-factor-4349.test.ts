import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { guideFor } from '@trainingai/shared/health/contributor-guide';
import { PROVISIONAL_BASELINE_NOTE, SCORE_GAP_TEXT } from '@trainingai/shared/health/score-gap-copy';
import { READINESS_WEIGHTS } from '@trainingai/shared/health/readiness-composite';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4349 choice 4A: a factor with no score of its own is not drawn as a low score.
const stubs = here('./contributor-card-stubs.ts');
const dom = await loadDom([
  {
    from: here('../../src/features/health/components/ContributorCard.tsx'),
    to: stubs,
    specifiers: [
      '../../../shared/ui/Pressable',
      '../../../shared/ui',
      '../../../shared/ui/HealthDetailLayout',
      '../../../shared/theme/ThemeProvider',
      './ExplainerCard',
    ],
  },
]);
const { ContributorCard } = await import('../src/features/health/components/ContributorCard.tsx');
const root = () => (globalThis as unknown as { document: Document }).document.getElementById('root')!;
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('every readiness row can be tapped to a detail', () => {
  for (const key of Object.keys(READINESS_WEIGHTS)) assert.ok(guideFor(key), key);
});

test('a learning row has a dashed track, the word learning, and says so to a screen reader', async () => {
  const weights = { restingHeartRate: 0.6, temperature: 0.25, sleepBalance: 0.15 };
  await dom.act(async () =>
    dom.root.render(
      dom.h(ContributorCard, {
        title: 'What goes into this score',
        weights,
        contributors: { restingHeartRate: 72, temperature: 50, sleepBalance: null },
        provisional: ['temperature', 'sleepBalance'],
        cases: { temperature: { gap: 'awaiting_baseline' }, sleepBalance: { gap: 'no_input' } },
      }),
    ),
  );
  const rows = [...root().querySelectorAll('button')];
  assert.deepEqual(
    rows.map((row) => row.getAttribute('aria-label')),
    ['Explain Resting heart rate', 'Explain Body temperature, learning', 'Explain Sleep balance, no data'],
    'the order is what it was',
  );
  assert.equal(rows[0].querySelector('[data-bar]')?.getAttribute('data-bar'), '0.72');
  for (const [at, row] of rows.entries()) {
    if (at === 0) continue;
    assert.equal(row.querySelector('[data-bar]'), null, 'no filled bar');
    assert.ok(row.querySelector('[data-testid^=learning-track]'));
    assert.match(row.textContent!, at === 1 ? /learning$/ : /no data$/);
    assert.doesNotMatch(row.textContent!, /%/);
  }
  assert.match(root().textContent!, /Rows without a number have no score yet\. Tap one to see what it needs\./);
  // The detail under each says what is missing, and keeps the weight.
  const detail = (at: number) => root().querySelectorAll('article')[at].textContent!;
  assert.ok(detail(1).startsWith(PROVISIONAL_BASELINE_NOTE));
  assert.ok(detail(2).startsWith(SCORE_GAP_TEXT.no_input));
  assert.match(detail(1), /Weighted 25% of your readiness score\./);
});

async function draw(contributors: Record<string, number | null>, gap: string | undefined) {
  const missing = Object.keys(contributors).filter((key) => contributors[key] === null);
  await dom.act(async () =>
    dom.root.render(
      dom.h(ContributorCard, {
        key: `${gap}`,
        title: 'What goes into this score',
        weights: READINESS_WEIGHTS,
        contributors,
        provisional: missing,
        cases: Object.fromEntries(missing.map((key) => [key, gap === undefined ? {} : { gap }])),
      }),
    ),
  );
}
const overnight = new Set(['restingHeartRate', 'previousNight', 'hrvBalance', 'temperature', 'recoveryIndex']);
const noOvernight = Object.fromEntries(
  Object.keys(READINESS_WEIGHTS).map((key) => [key, overnight.has(key) ? null : 70]),
);

test('a full history and no overnight reading: no data, never learning', async () => {
  await draw(noOvernight, 'no_input');
  const spoken = [...root().querySelectorAll('button')].map((row) => row.getAttribute('aria-label')!);
  assert.equal(spoken.filter((label) => label.endsWith(', no data')).length, overnight.size);
  assert.ok(spoken.every((label) => !label.endsWith(', learning')));
  const card = root().querySelector('div')!.textContent!;
  assert.match(card, /A row with no data has nothing recorded today\. Tap it to see what it needs\./);
  assert.doesNotMatch(card, /learning|Learning/);
});

test('learning rows only keep the learning line; an answer with no gap reads as learning', async () => {
  for (const gap of ['awaiting_baseline', undefined]) {
    await draw(noOvernight, gap);
    const card = root().querySelector('div')!.textContent!;
    assert.match(card, /Learning rows have no score yet\. Tap one to see what it needs\./);
    assert.doesNotMatch(card, /no data/);
  }
});
