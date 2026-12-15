import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

// #4790 items 2.5 and 2.7: the heart-rate detail's three trend cards get arrays that keep their
// identity between publishes, and the Day screen parses its payload when the payload changes. The
// screens need the native layer to mount, so each check reads the source that decides it (as
// home-memo-holds-4777 does).
const read = (path: string) => readFileSync(new URL(`../src/features/health/${path}`, import.meta.url), 'utf8');

test('the heart trend cards are memoised and take memoised day arrays', () => {
  const cards = read('components/HeartDetails.tsx');
  assert.match(cards, /export const HeartTrendCard = memo\(HeartTrendCardImpl\)/);
  assert.match(cards, /export const HeartProgress = memo\(HeartProgressImpl\)/);
  const screen = read('screens/HealthDetailScreen.tsx');
  assert.match(screen, /const heartTrendDays = useMemo\(/);
  const card = screen.slice(screen.indexOf('<HeartTrendCard'), screen.indexOf('/>', screen.indexOf('<HeartTrendCard')));
  assert.match(card, /days=\{heartTrendDays\[card\.key\]\}/);
  assert.doesNotMatch(card, /\.map\(/, 'the card is not handed a freshly mapped array');
});

test('the Day screen parses the payload in a memo, in the screen and in the read-through', () => {
  const src = read('screens/HealthDayScreen.tsx');
  assert.equal(src.match(/healthDaySchema\.safeParse\(state\.data\)/g)?.length, 2, 'two parse sites');
  assert.equal(
    src.match(/useMemo\(\(\) => \{\s*const parsed = healthDaySchema\.safeParse\(state\.data\);/g)?.length,
    2,
    'each inside useMemo',
  );
  assert.match(src, /\[state\.data\]/);
});
