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

test('Zone anchors is in the hub and owns no saved view: the heart-rate profile is the app’s own', async () => {
  const trial = trialById('zone-anchors');
  assert.ok(trial);
  assert.equal(trial.name, 'Zone anchors, explained');
  assert.equal(trial.screen, 'more-trial-zone-anchors');
  assert.deepEqual(TRIAL_VIEWS['zone-anchors'](), []);
  assert.equal((await forgot('zone-anchors', [])).length, 0, 'switching it off removes no copy the zone cards and workouts read');
});

test('the new Trials sit in the hub with a sentence each in the hub’s style', () => {
  for (const id of ['zone-anchors']) {
    const sentence = trialById(id)!.sentence;
    assert.ok(sentence.length >= 60 && sentence.length <= 100, `${id}: ${sentence.length}`);
    assert.ok(sentence.endsWith('.'), id);
  }
});
