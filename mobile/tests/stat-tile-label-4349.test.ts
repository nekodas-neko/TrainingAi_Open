// #4349: a stat tile's label is never cut off. Three in a row leave about 85 dp each, where the longest label
// takes three lines at 11 sp.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

test('the stat tile label wraps instead of shrinking or being cut', () => {
  const tile = readFileSync(new URL('../src/shared/ui/MetricTile.tsx', import.meta.url), 'utf8');
  const label = /<AppText variant="statLabel"[^>]*>/.exec(tile)?.[0] ?? '';
  assert.match(label, /flexGrow: 1/);
  assert.doesNotMatch(tile.slice(tile.indexOf('if (stat)'), tile.indexOf('{label}', tile.indexOf('if (stat)'))), /numberOfLines|adjustsFontSizeToFit/);
});
