import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

// One failed-read card for every Trial screen: the same copy was written out by hand in 90-odd screens.
const trials = join(import.meta.dirname, '../src/features/trials');
const files = ['screens', 'components'].flatMap((dir) =>
  readdirSync(join(trials, dir))
    .filter((name) => name.endsWith('.tsx'))
    .map((name) => ({ name, source: readFileSync(join(trials, dir, name), 'utf8') })),
);

test('the failed-read line is written once, in the shared card', () => {
  const card = readFileSync(join(trials, 'components/ReadFailedCard.tsx'), 'utf8');
  assert.match(card, /READ_FAILED_MESSAGE = 'Check your connection and try again\.'/);
  const handWritten = files.filter(({ source }) => /message=(\{)?["'`]Check your connection and try again\.["'`]/.test(source)).map(({ name }) => name);
  assert.deepEqual(handWritten, [], 'no screen writes the line out itself');
});

test('a screen that shows a failed read of its data uses the shared card, never an error StateCard with a bare Retry', () => {
  const screens = files.filter(({ name }) => name.endsWith('TrialScreen.tsx'));
  const using = screens.filter(({ source }) => /<(ReadFailedCard|JoinedPage)\b/.test(source));
  assert.ok(using.length >= screens.length - 5, `all but a few screens use it (${using.length} of ${screens.length})`);
  const hand = screens
    .filter(({ source }) => /<StateCard\s+error\s+title=\{?["`'][^]*?action="Retry"\s+(?:loading=\{[^}]*\}\s+)?onAction=\{/.test(source) && /Couldn’t load/.test(source))
    .map(({ name }) => name);
  assert.deepEqual(hand, []);
});
