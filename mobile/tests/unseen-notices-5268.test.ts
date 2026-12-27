// #5268 review. A status sheet shows an error in place of the notices, so closing it then, or
// tapping Retry, must not clear notices that were never on screen.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const source = (path: string) => readFile(new URL(`../src/features/${path}`, import.meta.url), 'utf8');

test('the Activity section acknowledges its notices only when no error is shown', async () => {
  assert.match(
    await source('health/components/ActivityDay.tsx'),
    /if \(!\(action\.error \?\? queue\.error \?\? activity\.error\)\) \{\s*void activity\.store\?\.acknowledgeSetAside/,
  );
});
test('the Nutrition status acknowledges its notices only when no error is shown', async () => {
  assert.match(
    await source('nutrition/components/NutritionElements.tsx'),
    /if \(!error\) \{\s*void n\.store\?\.acknowledgeSetAside/,
  );
});
