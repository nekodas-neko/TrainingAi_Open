import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { TRIALS, trialById } from '../src/features/trials/registry.ts';
import { TRIAL_VIEWS, forgetTrialViews } from '../src/features/trials/data/trial-resources.ts';
import { deloadLookbackSpec } from '../src/features/trials/data/deload-lookback.ts';
import { weekCountedDaysSpec } from '../src/features/trials/data/weekday-weekend.ts';
import { defaultTrialState } from '../src/features/trials/data/trial-state.ts';

const src = (name: string) => readFileSync(new URL(`../src/features/trials/screens/${name}.tsx`, import.meta.url), 'utf8');

test('the three trials are in the hub, off until switched on, each with a sentence that says what the screen does', () => {
  for (const id of ['weekday-weekend', 'supplement-adherence', 'deload-lookback'] as const) {
    const trial = trialById(id)!;
    assert.ok(trial, id);
    assert.match(trial.screen, /^more-trial-/);
    assert.ok(trial.sentence.endsWith('.') && trial.sentence.length > 40);
    assert.equal(defaultTrialState()[id].on, false);
  }
  assert.equal(new Set(TRIALS.map((t) => t.screen)).size, TRIALS.length, 'no two trials open the same screen');
  assert.match(trialById('weekday-weekend')!.sentence, /8 weeks/);
  assert.match(trialById('supplement-adherence')!.sentence, /taken, missed and unscheduled/);
  assert.match(trialById('deload-lookback')!.sentence, /2 weeks either side/);
});

test('turning the weekday trial off forgets its 56-day reads (and an older 14-day copy) and nothing of the 30-night sleep read', async () => {
  const forgotten: { path: string; query?: Record<string, string>; queryMatches?: (q: Record<string, string>) => boolean }[] = [];
  await forgetTrialViews({ forgetViews: async (views: typeof forgotten) => void forgotten.push(...views) } as never, 'weekday-weekend', []);
  const counted = forgotten.find((v) => v.path === '/api/nutrition/counted-days')!;
  assert.equal(counted.queryMatches!({ days: '56' }), true);
  assert.equal(counted.queryMatches!({ days: '14' }), true, 'a 14-day copy an earlier version saved goes too');
  assert.equal(counted.queryMatches!({ days: '30' }), false);
  const sleep = forgotten.find((v) => v.path === '/api/sleep-sessions')!;
  assert.equal(sleep.queryMatches!({ to: '2026-12-14', days: '56' }), true);
  assert.equal(sleep.queryMatches!({ to: '2026-12-14' }), false);
  assert.equal(weekCountedDaysSpec('2026-12-14').query.days, '56');
  assert.deepEqual(TRIAL_VIEWS['supplement-adherence'](), []);
  assert.equal(deloadLookbackSpec.cache(), false);
});

test('the screens read through useTrialResource, label cards for TalkBack, and offer no advice', () => {
  for (const name of ['WeekdayWeekendTrialScreen', 'SupplementAdherenceTrialScreen', 'DeloadLookbackTrialScreen']) {
    const source = src(name);
    assert.match(source, /useTrialResource\(/);
    assert.match(source, /accessibilityLabel=/);
    assert.match(source, /<TrialOff \/>/);
    assert.match(source, /Couldn’t load/);
    assert.doesNotMatch(source, /you should|try to|recommend|aim for|deprived/i);
    assert.doesNotMatch(source, /fetch\(|\.post\(|\.put\(/);
  }
  assert.match(src('DeloadLookbackTrialScreen'), /Not enough deloads yet/);
});

test('the supplement grid never uses a warning colour, and says each state in words as well as by fill', () => {
  const source = src('SupplementAdherenceTrialScreen');
  assert.doesNotMatch(source, /colors\.danger|tones\.(danger|warning)|status\.|variant="(danger|warning)"/);
  assert.match(source, /Key: filled is taken, outlined is missed, empty is not scheduled/);
});
