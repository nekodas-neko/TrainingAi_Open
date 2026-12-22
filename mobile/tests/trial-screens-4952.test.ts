import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { TRIALS } from '../src/features/trials/registry.ts';
import { TRIAL_SCREEN_LOADERS, isTrialScreen } from '../src/app/trial-screens.ts';

// #4952: Trial screens load on first open, so each registry screen needs a loader here.
test('every screen id in the Trials registry has a loader', () => {
  for (const trial of TRIALS) {
    assert.equal(isTrialScreen(trial.screen), true, `${trial.id} (${trial.screen}) has no loader`);
    assert.equal(typeof TRIAL_SCREEN_LOADERS[trial.screen], 'function');
  }
});

test('App.tsx no longer imports a Trial screen at launch', () => {
  const app = readFileSync(new URL('../src/app/App.tsx', import.meta.url), 'utf8');
  // Any import or require of a Trial screen file other than the hub, single- or multi-line.
  const eager = app.match(/(?:from|require\()\s*'[^']*features\/trials\/screens\/(?!TrialsScreen')\w+'/g) ?? [];
  assert.deepEqual(eager, []);
});

test('each loader points at a screen file that exists', () => {
  const source = readFileSync(new URL('../src/app/trial-screens.ts', import.meta.url), 'utf8');
  const paths = [...source.matchAll(/require\('([^']+)'\)/g)].map((m) => m[1]);
  assert.equal(paths.length, Object.keys(TRIAL_SCREEN_LOADERS).length);
  for (const p of paths) {
    assert.ok(existsSync(new URL(`${p.replace('../', '../src/')}.tsx`, import.meta.url)), p);
  }
});
