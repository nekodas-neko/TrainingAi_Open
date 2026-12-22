import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// #4346 item 6: neighbouring icon buttons need at least 8 dp between them (gap "sm"; "xs" is 4).
const files = [
  '../src/features/workouts/screens/GuidedWorkoutScreen.tsx',
  '../src/features/workouts/components/WorkoutSessionHub.tsx',
  '../src/features/workouts/screens/WorkoutHistoryScreen.tsx',
  '../src/features/programs/ProgramCard.tsx',
];

for (const file of files) {
  test(`${file.split('/').pop()}: no row of icon buttons uses the 4 dp gap`, () => {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8');
    const tight = [...source.matchAll(/<Stack\b[^>]*direction="row"[^>]*gap="xs"[^>]*>([\s\S]*?)<\/Stack>/g)]
      .filter((match) => (match[1].match(/<IconButton\b/g) ?? []).length >= 2);
    assert.equal(tight.length, 0);
  });
}
