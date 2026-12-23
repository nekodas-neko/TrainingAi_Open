import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { TRIALS, trialById } from '../src/features/trials/registry.ts';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { deloadLookbackSpec } from '../src/features/trials/data/deload-lookback.ts';
import { defaultTrialState } from '../src/features/trials/data/trial-state.ts';

const src = (name: string) => readFileSync(new URL(`../src/features/trials/screens/${name}.tsx`, import.meta.url), 'utf8');

test('both trials are in the hub, off until switched on, each with a sentence that says what the screen does', () => {
  for (const id of ['supplement-adherence', 'deload'] as const) {
    const trial = trialById(id)!;
    assert.ok(trial, id);
    assert.match(trial.screen, /^more-trial-/);
    assert.ok(trial.sentence.endsWith('.') && trial.sentence.length > 40);
    assert.equal(defaultTrialState()[id].on, false);
  }
  assert.equal(new Set(TRIALS.map((t) => t.screen)).size, TRIALS.length, 'no two trials open the same screen');
  assert.match(trialById('supplement-adherence')!.sentence, /taken, missed and unscheduled/);
  assert.match(trialById('deload')!.sentence, /2 weeks either side/);
});

test('the screens read through useTrialResource, label cards for TalkBack, and offer no advice', () => {
  for (const name of ['SupplementAdherenceTrialScreen', 'DeloadTrialScreen']) {
    const source = src(name);
    assert.match(source, /useTrialResource\(/);
    assert.match(source, /accessibilityLabel=/);
    assert.match(source, /<TrialOff \/>/);
    assert.match(source, /Couldn’t load/);
    assert.doesNotMatch(source, /you should|try to|recommend|aim for|deprived/i);
    assert.doesNotMatch(source, /fetch\(|\.post\(|\.put\(/);
  }
  assert.deepEqual(TRIAL_VIEWS['supplement-adherence'](), []);
  assert.equal(deloadLookbackSpec.cache(), false);
  assert.match(src('DeloadTrialScreen'), /notEnough\('deloads', result\.count, MIN_DELOADS\)/);
});

test('the supplement grid never uses a warning colour, and says each state in words as well as by fill', () => {
  const source = src('SupplementAdherenceTrialScreen');
  assert.doesNotMatch(source, /colors\.danger|tones\.(danger|warning)|status\.|variant="(danger|warning)"/);
  assert.match(source, /Key: filled is taken, outlined is missed, empty is not scheduled/);
});
