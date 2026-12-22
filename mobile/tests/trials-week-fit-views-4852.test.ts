import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TRIAL_VIEWS, forgetTrialViews } from '../src/features/trials/data/trial-resources.ts';
import { trialById } from '../src/features/trials/registry.ts';

// #4852: the new Trials are in the hub with a sentence in the hub's style, and each forgets its own saved views when
// switched off. These need the real trial-resources module, which the rendered tests (they redirect the native modules) cannot import.

const forgot = async (id: Parameters<typeof forgetTrialViews>[1], stillOn: Parameters<typeof forgetTrialViews>[2]) => {
  const forgotten: unknown[] = [];
  await forgetTrialViews({ forgetViews: async (views) => void forgotten.push(...views) }, id, stillOn);
  return forgotten;
};

test('Week fit is in the hub, and forgets the received-list copy only when the other Trials that read it are off too', async () => {
  const trial = trialById('program-week-fit');
  assert.ok(trial);
  assert.equal(trial.name, 'Week fit of a program I was sent');
  assert.equal(trial.screen, 'more-trial-program-week-fit');
  assert.deepEqual(TRIAL_VIEWS['program-week-fit'](), [{ path: '/api/trainer/assigned-to-me' }]);
  assert.equal((await forgot('program-week-fit', [])).length, 1);
  for (const other of ['whats-new', 'program-follow', 'training-others', 'before-you-send'] as const) {
    assert.equal((await forgot('program-week-fit', [other])).length, 0, other);
  }
});

test('Friends’ meals by protein is in the hub and owns no saved view: each friend’s meals are held in memory only', async () => {
  const trial = trialById('friends-meals-protein');
  assert.ok(trial);
  assert.equal(trial.name, 'Friends’ meals by protein');
  assert.equal(trial.screen, 'more-trial-friends-meals-protein');
  assert.deepEqual(TRIAL_VIEWS['friends-meals-protein'](), []);
  assert.equal((await forgot('friends-meals-protein', [])).length, 0, 'switching it off removes no saved copy, and the friends list stays the app’s own');
});

test('the new Trials sit in the hub with a sentence each in the hub’s style', () => {
  for (const id of ['program-week-fit', 'friends-meals-protein']) {
    const sentence = trialById(id)!.sentence;
    assert.ok(sentence.length >= 60 && sentence.length <= 100, `${id}: ${sentence.length}`);
    assert.ok(sentence.endsWith('.'), id);
  }
});
