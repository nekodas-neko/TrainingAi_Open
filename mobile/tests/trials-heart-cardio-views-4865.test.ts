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

test('Zones by kind of day is in the hub, holds its zone minutes in memory only and shares the runs view with the other run Trials', async () => {
  const trial = trialById('zones-by-day');
  assert.ok(trial);
  assert.equal(trial.name, 'Zones by kind of day');
  assert.equal(trial.screen, 'more-trial-zones-by-day');
  assert.deepEqual(TRIAL_VIEWS['zones-by-day'](), [{ path: '/api/activity-logs', query: { days: '90' } }]);
  assert.equal((await forgot('zones-by-day', [])).length, 1, 'the 90 days of runs go when no other run Trial is on');
  assert.equal((await forgot('zones-by-day', ['race-times'])).length, 0, 'and stay while Race times is on');
});

test('Other cardio by type is in the hub and shares the 90 days of activities with the run Trials', async () => {
  const trial = trialById('other-cardio');
  assert.ok(trial);
  assert.equal(trial.name, 'Other cardio by type');
  assert.equal(trial.screen, 'more-trial-other-cardio');
  assert.deepEqual(TRIAL_VIEWS['other-cardio'](), [{ path: '/api/activity-logs', query: { days: '90' } }]);
  assert.equal((await forgot('other-cardio', [])).length, 1);
  for (const other of ['race-times', 'run-mileage', 'zones-by-day'] as const) assert.equal((await forgot('other-cardio', [other])).length, 0, other);
});

test('the new Trials sit in the hub with a sentence each in the hub’s style', () => {
  for (const id of ['zone-anchors', 'zones-by-day', 'other-cardio']) {
    const sentence = trialById(id)!.sentence;
    assert.ok(sentence.length >= 60 && sentence.length <= 100, `${id}: ${sentence.length}`);
    assert.ok(sentence.endsWith('.'), id);
  }
});
