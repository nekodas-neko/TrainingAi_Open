import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { TRIALS, trialById } from '../src/features/trials/registry.ts';
import { TRIAL_VIEWS, forgetTrialViews } from '../src/features/trials/data/trial-resources.ts';
import { defaultTrialState } from '../src/features/trials/data/trial-state.ts';

const IDS = ['readiness-lifts', 'best-time', 'last-meal'] as const;
const NAMES = ['ReadinessLiftsTrialScreen', 'BestTimeTrialScreen', 'LastMealTrialScreen'];
const src = (name: string) => readFileSync(new URL(`../src/features/trials/screens/${name}.tsx`, import.meta.url), 'utf8');

test('the three trials are in the hub, off until switched on, each with its own screen and a sentence that says what it shows', () => {
  for (const id of IDS) {
    const trial = trialById(id)!;
    assert.ok(trial, id);
    assert.match(trial.screen, /^more-trial-/);
    assert.ok(trial.sentence.endsWith('.') && trial.sentence.length > 60);
    assert.equal(defaultTrialState()[id].on, false);
  }
  assert.equal(new Set(TRIALS.map((t) => t.screen)).size, TRIALS.length, 'no two trials open the same screen');
  assert.match(trialById('readiness-lifts')!.sentence, /last 180 days.*readiness band/);
  assert.match(trialById('best-time')!.sentence, /time of day.*weekday/);
  assert.match(trialById('last-meal')!.sentence, /under 2 hours, 2 to 4 hours, over 4 hours/);
});

test('turning one off forgets what is its own: nothing is saved, so nothing is left and no view of the app’s is touched', async () => {
  for (const id of IDS) assert.deepEqual(TRIAL_VIEWS[id](), [], id);
  const forgotten: unknown[] = [];
  for (const id of IDS) await forgetTrialViews({ forgetViews: async (views: unknown[]) => void forgotten.push(...views) } as never, id, []);
  assert.deepEqual(forgotten, [], 'no saved copy to remove, and none of the app’s views listed');
});

test('each screen reads through the gate, labels its cards for TalkBack, says its states, and offers no advice or verdict', () => {
  for (const name of NAMES) {
    const source = src(name);
    assert.match(source, /useTrialResource\(/);
    assert.match(source, /<TrialOff \/>/);
    assert.match(source, /Couldn’t load/);
    assert.match(source, /<GroupCard\b/);
    assert.match(source, /accessibilityLabel=|label={b.label}/);
    assert.doesNotMatch(source, /you should|try to|recommend|aim for|best for you|worst|better|worse/i);
    assert.doesNotMatch(source, /fetch\(|\.post\(|\.put\(/);
    assert.doesNotMatch(source, /colors\.(danger|warning|success)|tones\.(danger|warning)|variant="(danger|warning)"/);
    assert.match(source, /not what causes it|CAUSE_LINE/);
  }
  const card = readFileSync(new URL('../src/features/trials/components/GroupCard.tsx', import.meta.url), 'utf8');
  assert.match(card, /<Card accessible accessibilityLabel=\{label\}>/);
});

test('session RPE is not read by any of the three', () => {
  for (const file of ['readiness-lifts', 'best-time', 'last-meal']) {
    assert.doesNotMatch(readFileSync(new URL(`../src/features/trials/data/${file}.ts`, import.meta.url), 'utf8'), /sessionRpe|session_rpe|rpe/i, file);
  }
});
