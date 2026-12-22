import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// #4346 item 9: muted text uses the muted tone, never an opacity on the text.
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('the rest ring hint is plain muted text', () => {
  const clocks = read('../src/features/workouts/components/WorkoutClocks.tsx');
  const hint = clocks.slice(clocks.indexOf('Tap to start early') - 220, clocks.indexOf('Tap to start early'));
  assert.match(hint, /tone="muted"/);
  assert.doesNotMatch(hint, /opacity/);
});

test('a zone that is not needed is muted by tone, not dimmed by opacity', () => {
  assert.doesNotMatch(read('../src/features/activities/components/CardioCards.tsx'), /opacity:\s*0\.45/);
});
