import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { createElement, type ReactElement } from 'react';

// #4345 item 4: an empty rung dims its sprite only; its count and numeral stay readable.
const at = (path: string) => new URL(path, import.meta.url).href;
const chain = at('../src/features/collection/components/TierChain.tsx');
const stubs = at('./fixtures/tier-chain-stubs.ts');
const replaced = /^(react-native|(\.\.\/)+shared\/.*|\.\/CatSprite)$/;
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === chain && replaced.test(specifier)) return { url: stubs, shortCircuit: true };
    return next(specifier, context);
  },
});
const server = 'react-dom/server';
const { renderToStaticMarkup } = (await import(server)) as {
  renderToStaticMarkup: (element: ReactElement) => string;
};
const { TierChain } = await import(chain);

const tiers = [
  { name: 'One', numeral: 'I', count: 3, cost: 0 },
  { name: 'Two', numeral: 'II', count: 0, cost: 4 },
];
const html = renderToStaticMarkup(createElement(TierChain, { faucet: 'meals', tiers }));

test('only the sprite is dimmed: the dimmed wrapper holds no text', () => {
  const dimmed = [...html.matchAll(/<div data-opacity="0\.35">(.*?)<\/div>/g)];
  assert.equal(dimmed.length, 1);
  assert.match(dimmed[0]![1]!, /data-sprite/);
  assert.ok(!/<span/.test(dimmed[0]![1]!));
});
test('numerals are caption size at the muted tone', () => {
  assert.match(html, /data-variant="caption" data-tone="muted">II</);
  assert.match(html, /data-variant="caption" data-tone="muted">0</);
});
