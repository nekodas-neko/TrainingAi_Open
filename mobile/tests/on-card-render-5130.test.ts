// #5130: the real Card, AppText and Icon together. In Light a coloured word or icon on a tinted card
// is drawn in the darker shade; in Dark, and off such a card, in the colour it was given.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import * as React from 'react';
import { createElement as h, type ReactElement } from 'react';
import { createTheme } from '../src/shared/theme/theme';
import { accentHeadingColor } from '../src/shared/theme/accent-heading';

(globalThis as { React?: unknown }).React = React;
const ui = (name: string) => new URL(`../src/shared/ui/${name}.tsx`, import.meta.url).href;
const real = ['Card', 'AppText', 'Icon'].map(ui);
const stubs = new URL('./fixtures/on-card-stubs-5130.ts', import.meta.url).href;
const stubbed = new Set(['react-native', 'react-native-svg', './ColorSwatches', './BoundedSvgLayer', '../theme/ThemeProvider']);
registerHooks({
  resolve(specifier, context, next) {
    if (real.includes(context.parentURL ?? '') && (stubbed.has(specifier) || specifier.startsWith('lucide-react-native/')))
      return { url: stubs, shortCircuit: true };
    return next(specifier, context);
  },
});
const server = 'react-dom/server';
const { renderToStaticMarkup } = (await import(server)) as {
  renderToStaticMarkup: (element: ReactElement) => string;
};
const [{ Card }, { AppText }, { Icon }] = await Promise.all(real.map((url) => import(url)));
const { world } = await import('./fixtures/on-card-stubs-5130');

const accent = createTheme('light', 'gold').homeCards.recommendedToday;

/** The colours drawn, in order: a brand word, a word and an icon in the accent, a brand icon, a button's white label. */
function drawn(card: string | undefined) {
  const { theme } = world;
  const markup = renderToStaticMarkup(
    h(Card, { accent: card },
      h(AppText, { tone: 'brand' }, 'Log'),
      h(AppText, { style: { color: accent } }, 'Energy'),
      h(Icon, { name: 'moon', color: accent }),
      h(Icon, { name: 'forward', tone: 'brand' }),
      h(AppText, { style: { color: theme.colors.onBrand } }, 'Start'),
    ),
  );
  return [...markup.matchAll(/data-color="([^"]+)"/g)].map((m) => m[1]);
}
const given = () => {
  const { brandText, onBrand } = world.theme.colors;
  return [brandText, accent, accent, brandText, onBrand];
};

test('Light: coloured words and icons on a tinted card take the darker shade', () => {
  world.theme = createTheme('light', 'gold');
  const [brand, word, icon, brandIcon, onBrand] = given();
  const shade = (color: string) => accentHeadingColor(color, world.theme, 4.5, accent);
  assert.notEqual(shade(word), word);
  assert.deepEqual(drawn(accent), [shade(brand), shade(word), shade(icon), shade(brandIcon), onBrand]);
});

test('Light: a card with no accent draws the colours it was given', () => {
  world.theme = createTheme('light', 'gold');
  assert.deepEqual(drawn(undefined), given());
  assert.deepEqual(drawn('transparent'), given());
});

test('Dark: a tinted card draws the colours it was given', () => {
  world.theme = createTheme('dark', 'gold');
  assert.deepEqual(drawn(accent), given());
});
