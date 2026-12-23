import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import * as React from 'react';
import { createElement, type ReactElement } from 'react';

// #4576 C: a ladder card keeps the activity as its title and names the row under it in grey.
(globalThis as { React?: unknown }).React = React;
const card = new URL('../src/features/collection/components/LadderCard.tsx', import.meta.url).href;
const stubs = new URL('./fixtures/props-stubs.ts', import.meta.url).href;
const nothing = 'data:text/javascript,export const CatRoster=()=>null;export const TierChain=()=>null;';
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === card) {
      if (specifier.startsWith('../../../shared/')) return { url: stubs, shortCircuit: true };
      if (specifier === './CatRoster' || specifier === './TierChain') return { url: nothing, shortCircuit: true };
    }
    return next(specifier, context);
  },
});
const server = 'react-dom/server';
const { renderToStaticMarkup } = (await import(server)) as {
  renderToStaticMarkup: (element: ReactElement) => string;
};
const { LadderCard } = await import(card);
const { ladderModel } = await import('../src/features/collection/data/view.ts');

const empty = { stock: [0, 0, 0, 0, 0, 0], cats: [], decayEvents: 0, bank: 0 };
const collections = { workout: empty, steps: empty, health: empty, cardio: empty };

test('each ladder shows its activity, then its row name in grey', () => {
  for (const [faucet, title, row] of [
    ['workout', 'Workouts', 'Tank'],
    ['steps', 'Steps', 'Ranger'],
    ['health', 'Health logging', 'Health cat'],
    ['cardio', 'Cardio sessions', 'Rogue'],
  ] as const) {
    const ladder = ladderModel(faucet, collections as never);
    assert.deepEqual([ladder.title, ladder.rowName], [title, row]);
    const markup = renderToStaticMarkup(createElement(LadderCard, { ladder }));
    assert.match(markup, new RegExp(`${title}.*&quot;tone&quot;:&quot;muted&quot;[^>]*>${row}<`));
  }
});
