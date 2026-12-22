import assert from 'node:assert/strict';
import { test } from 'node:test';
import { V2_LADDERS } from '@trainingai/shared/collection/ladder';
import { FAUCET_ORDER } from '@trainingai/shared/collection/summary';
import { catArtFor } from '../src/features/collection/art/index.ts';
import { createAstCache } from '../src/features/collection/art/ast-cache.ts';

// #4482 item 2: the Collection screen drew about 40 sprites, each parsing its own 4-10 KB string.
// react-native-svg cannot load in this runner, so the cache takes the parser and a counting stand-in
// is used; the real binding is `art/ast.ts`, one line.
const tiers = FAUCET_ORDER.flatMap((faucet) =>
  V2_LADDERS[faucet].tiers.map((_, tier) => ({ faucet, tier })),
);

test('drawing every tier six times parses each distinct drawing once', () => {
  const cache = createAstCache((xml) => ({ xml }));
  const distinct = new Set(tiers.map((t) => catArtFor(t.faucet, t.tier)));
  for (let copy = 0; copy < 6; copy++) for (const t of tiers) cache.get(catArtFor(t.faucet, t.tier));
  assert.equal(cache.parses(), distinct.size);
  assert.ok(distinct.size < tiers.length * 6);
});

test('every copy of a drawing is the one parsed result, as parse() would give it', () => {
  const cache = createAstCache((xml) => ({ xml }));
  for (const t of tiers) {
    const xml = catArtFor(t.faucet, t.tier);
    assert.ok(xml);
    assert.deepEqual(cache.get(xml), { xml });
    assert.equal(cache.get(xml), cache.get(xml));
  }
});

test('missing art and art that will not parse give no drawing, and a bad string is tried once', () => {
  let tries = 0;
  const cache = createAstCache(() => {
    tries += 1;
    throw new Error('bad');
  });
  assert.equal(cache.get(undefined), null);
  assert.equal(cache.get('<svg'), null);
  assert.equal(cache.get('<svg'), null);
  assert.equal(tries, 1);
});
