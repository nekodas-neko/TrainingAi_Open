import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { LANDMARK_NAMES } from '../src/integrations/pose-landmarker/types.ts';

// Three lists of the 33 landmark names (Kotlin, this wrapper, the shared rep-check types) must agree.
const here = import.meta.dirname;

function namesIn(source: string, open: RegExp): string[] {
  const start = source.search(open);
  assert.ok(start >= 0, 'list not found');
  const end = source.indexOf(')', start);
  const end2 = source.indexOf(']', start);
  const stop = [end, end2].filter((n) => n > start).sort((a, b) => a - b)[0];
  return [...source.slice(start, stop).matchAll(/"([a-z_]+)"|'([a-z_]+)'/g)].map((m) => m[1] ?? m[2]);
}

test('the Kotlin names are the wrapper names, in order', () => {
  const kt = readFileSync(join(here, '..', 'modules', 'pose-landmarker', 'android', 'src', 'main', 'java', 'expo', 'modules', 'poselandmarker', 'TrackShape.kt'), 'utf8');
  assert.deepEqual(namesIn(kt, /LANDMARK_NAMES: List<String> = listOf\(/), [...LANDMARK_NAMES]);
});

test('there are 33 names', () => {
  assert.equal(LANDMARK_NAMES.length, 33);
  assert.equal(new Set(LANDMARK_NAMES).size, 33);
});

// Until step 3 (#4897) is merged the shared file is not on this branch; then this checks it too.
const shared = join(here, '..', '..', 'packages', 'shared', 'src', 'workout', 'rep-check', 'landmarks.ts');
test('the shared rep-check names match, once they exist', { skip: !existsSync(shared) && 'rep-check landmarks not merged yet' }, () => {
  const src = readFileSync(shared, 'utf8');
  assert.deepEqual(namesIn(src, /LANDMARK_NAMES = \[/), [...LANDMARK_NAMES]);
});
