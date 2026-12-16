import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('the Plate loader and Warm-up ladder key their record rows by exercise id, falling back to the name (#4813)', () => {
  for (const file of ['PlateLoaderTrialScreen', 'WarmUpLadderTrialScreen']) {
    const text = source(`../src/features/trials/screens/${file}.tsx`);
    assert.match(text, /key=\{lift\.exerciseId \?\? lift\.exerciseName\}/, file);
    assert.doesNotMatch(text, /key=\{lift\.exerciseName\}/, file);
  }
});
