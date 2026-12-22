// #4547 fix round 2. Callers nobody asked for on screen (a health import, a night landing, the upload that
// confirms an earlier health write) expire views so they are read again, but never end a hold on a good
// copy. The person's own writes still do, for the views that list what they did.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { expireInBackground, healthReadPaths } from '../src/core/sync/health-invalidation.ts';
import { healthChanged } from '../src/features/health/data/health-changed.ts';

type Call = { paths: string[]; background: boolean };
const recorder = () => {
  const calls: Call[] = [];
  const workouts: unknown[] = [];
  return {
    calls,
    workouts,
    resources: {
      invalidate: (paths: string[], _keep?: undefined, options?: { background?: boolean }) =>
        calls.push({ paths, background: options?.background === true }),
      clearDraft: async () => undefined,
      refreshVisible: () => undefined,
    },
    invalidateWorkouts: (options?: { background?: boolean }) => workouts.push(options?.background === true),
  };
};

test('expireInBackground expires the paths as a background invalidation', () => {
  const r = recorder();
  expireInBackground(r.resources, healthReadPaths);
  assert.deepEqual(r.calls, [{ paths: healthReadPaths, background: true }]);
  expireInBackground(null, healthReadPaths);
});

test('the Health store: a manual write ends holds, the upload confirming it does not', () => {
  const manual = recorder();
  healthChanged(manual.resources, () => 'Australia/Brisbane', manual.invalidateWorkouts)();
  assert.equal(manual.calls[0].background, false);
  assert.deepEqual(manual.workouts, [false]);
  const confirmed = recorder();
  healthChanged(confirmed.resources, () => 'Australia/Brisbane', confirmed.invalidateWorkouts)({ workouts: true });
  assert.equal(confirmed.calls[0].background, true);
  assert.deepEqual(confirmed.workouts, [true]);
});

// The three hooks that run on their own build real stores with native readers, so they are not rendered
// here; this pins that each still goes through the background helper and the catalogue's background option.
for (const [file, catalogueToo] of [
  ['../src/features/health/useDeviceHealthImport.android.ts', true],
  ['../src/features/health/useAppleHealthImport.ts', true],
  ['../src/features/health/OuraHandoffProvider.tsx', false],
] as const) {
  test(`${file.split('/').pop()} expires views through the background helper`, () => {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.match(source, /expireInBackground\(resources, /);
    assert.doesNotMatch(source, /resources\?\.invalidate\(/);
    if (catalogueToo) assert.match(source, /invalidate(Workouts)?\(\{ background: true \}\)/);
  });
}
