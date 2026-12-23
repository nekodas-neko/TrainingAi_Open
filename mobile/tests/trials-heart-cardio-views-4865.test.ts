import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TRIAL_VIEWS, forgetTrialViews } from '../src/features/trials/data/trial-resources.ts';
import { trialById } from '../src/features/trials/registry.ts';

// #4865: the new Trials are in the hub with a sentence in the hub's style, and each forgets its own saved views when
// switched off. These need the real trial-resources module, which the rendered tests (they redirect the native modules) cannot import.

const forgot = async (id: Parameters<typeof forgetTrialViews>[1], stillOn: Parameters<typeof forgetTrialViews>[2]) => {
  const forgotten: unknown[] = [];
  await forgetTrialViews({ forgetViews: async (views) => void forgotten.push(...views) }, id, stillOn);
  return forgotten;
};

test('Other cardio by type is in the hub and shares the 90 days of activities with the run Trials', async () => {
  const trial = trialById('other-cardio');
  assert.ok(trial);
  assert.equal(trial.name, 'Other cardio by type');
  assert.equal(trial.screen, 'more-trial-other-cardio');
  assert.deepEqual(TRIAL_VIEWS['other-cardio'](), [{ path: '/api/activity-logs', query: { days: '90' } }]);
  assert.equal((await forgot('other-cardio', [])).length, 1);
  for (const other of ['runs', 'zones'] as const) assert.equal((await forgot('other-cardio', [other])).length, 0, other);
});

test('the new Trials sit in the hub with a sentence each in the hub’s style', () => {
  for (const id of ['other-cardio']) {
    const sentence = trialById(id)!.sentence;
    assert.ok(sentence.length >= 60 && sentence.length <= 100, `${id}: ${sentence.length}`);
    assert.ok(sentence.endsWith('.'), id);
  }
});
