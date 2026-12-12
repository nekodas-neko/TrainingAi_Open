import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { createElement, type ReactElement } from 'react';
import { answeredSleepFeelDisplay } from '../src/features/health/data/morning-scale.ts';

// #4244 item 2: Home's readiness card shows the sleep rating row when only sleep is rated.
const at = (path: string) => new URL(path, import.meta.url).href;
const card = at('../src/features/home/components/ReadinessPromptCard.tsx');
const row = at('../src/features/home/components/SleepRatingRow.tsx');
const stubs = at('./fixtures/readiness-card-stubs.ts');
const stubbed = new Set([
  '../../../shared/ui',
  '../../../shared/theme/ThemeProvider',
  '../../../shared/ui/Pressable',
  '../data/HomeProvider',
  '../data/useReadinessQuestion',
  'react-native',
]);
registerHooks({
  resolve(specifier, context, next) {
    if ((context.parentURL === card || context.parentURL === row) && stubbed.has(specifier))
      return { url: stubs, shortCircuit: true };
    return next(specifier, context);
  },
});
const server = 'react-dom/server';
const { renderToStaticMarkup } = (await import(server)) as {
  renderToStaticMarkup: (element: ReactElement) => string;
};
const { ReadinessPromptCard } = await import(card);
const { SleepRatingRow } = await import(row);
const { state } = await import(stubs);

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const noop = () => {};
const logged = createElement('p', null, 'LOGGED CARD');
function render(rated: { sleepQualityFeel: number | null; sleepQualityFeelTouched: boolean } | null, mood: unknown = null) {
  state.mood = mood;
  const feel = answeredSleepFeelDisplay(rated);
  return renderToStaticMarkup(
    createElement(ReadinessPromptCard, {
      openReadiness: noop,
      logged,
      rating: feel != null ? createElement(SleepRatingRow, { feel }) : null,
    }),
  );
}

test('a sleep rating with no energy shows the rating row above the prompt', () => {
  const html = render({ sleepQualityFeel: 2, sleepQualityFeelTouched: true });
  const t = text(html);
  assert.match(t, /Good/);
  assert.match(t, /4\/5/);
  assert.match(t, /Your rating, not a score/);
  assert.ok(t.indexOf('4/5') < t.indexOf('Sore somewhere?'), 'the energy prompt stays below the row');
  assert.match(html, /aria-label="Log soreness"/);
});

test('no rating shows no row, just the prompt', () => {
  for (const unanswered of [null, { sleepQualityFeel: 3, sleepQualityFeelTouched: false }]) {
    const t = text(render(unanswered));
    assert.doesNotMatch(t, /\/5|Your rating/);
    assert.equal(t, 'Sore somewhere? Log soreness');
  }
});

test('with energy logged the card is the logged variant, unchanged', () => {
  const html = render({ sleepQualityFeel: 2, sleepQualityFeelTouched: true }, { energyLevel: 'ok' });
  assert.equal(html, '<p>LOGGED CARD</p>');
});

test('the logged variant draws its rating row from the same component', async () => {
  const widgets = await readFile(
    new URL('../src/features/home/components/HomeWidgets.tsx', import.meta.url),
    'utf8',
  );
  assert.equal(widgets.match(/<SleepRatingRow feel=\{feel\} \/>/g)?.length, 2);
});
