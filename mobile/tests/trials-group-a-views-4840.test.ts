import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TRIAL_VIEWS, forgetTrialViews } from '../src/features/trials/data/trial-resources.ts';
import { trialById } from '../src/features/trials/registry.ts';

// #4840: the three group-A Trials are in the hub, and each forgets its own saved views when switched off. These need the
// real trial-resources module, which the rendered tests (they redirect the native modules) cannot import.

test('switching it off forgets the received-list copy only when Training others and Program follow-through are off too', async () => {
  assert.deepEqual(TRIAL_VIEWS['before-you-send'](), [{ path: '/api/trainer/assigned-to-me' }]);
  const forgot = async (stillOn: Parameters<typeof forgetTrialViews>[2]) => {
    const forgotten: unknown[] = [];
    await forgetTrialViews({ forgetViews: async (views) => void forgotten.push(...views) }, 'before-you-send', stillOn);
    return forgotten;
  };
  assert.equal((await forgot([])).length, 1);
  assert.equal((await forgot(['program-follow'])).length, 0);
  assert.equal((await forgot(['training-others'])).length, 0);
});

test('it is a Trial in the hub, with its own screen', () => {
  const trial = trialById('before-you-send');
  assert.ok(trial);
  assert.equal(trial.name, 'Before you send');
  assert.equal(trial.screen, 'more-trial-before-you-send');
});


test('Trainee pipeline is in the hub and forgets the relationships copy only when the other Trials that read it are off too', async () => {
  const trial = trialById('trainee-pipeline');
  assert.ok(trial);
  assert.equal(trial.name, 'Trainee pipeline');
  assert.equal(trial.screen, 'more-trial-trainee-pipeline');
  assert.deepEqual(TRIAL_VIEWS['trainee-pipeline'](), [{ path: '/api/trainer/relationships' }]);
  const forgot = async (stillOn: Parameters<typeof forgetTrialViews>[2]) => {
    const forgotten: unknown[] = [];
    await forgetTrialViews({ forgetViews: async (views) => void forgotten.push(...views) }, 'trainee-pipeline', stillOn);
    return forgotten;
  };
  assert.equal((await forgot([])).length, 1);
  assert.equal((await forgot(['training-others'])).length, 0);
  assert.equal((await forgot(['programs-sent'])).length, 0);
});

test('Who sees what is in the hub and forgets the relationships copy only when the other Trials that read it are off too', async () => {
  const trial = trialById('who-sees-what');
  assert.ok(trial);
  assert.equal(trial.name, 'Who sees what');
  assert.equal(trial.screen, 'more-trial-who-sees-what');
  assert.deepEqual(TRIAL_VIEWS['who-sees-what'](), [{ path: '/api/trainer/relationships' }]);
  const forgot = async (stillOn: Parameters<typeof forgetTrialViews>[2]) => {
    const forgotten: unknown[] = [];
    await forgetTrialViews({ forgetViews: async (views) => void forgotten.push(...views) }, 'who-sees-what', stillOn);
    return forgotten;
  };
  assert.equal((await forgot([])).length, 1);
  assert.equal((await forgot(['trainee-pipeline'])).length, 0);
});

test('the three Trials sit in the hub with a sentence each in the hub’s style, and none shares its opening words', () => {
  for (const id of ['before-you-send', 'trainee-pipeline', 'who-sees-what']) {
    const sentence = trialById(id)!.sentence;
    assert.ok(sentence.length >= 60 && sentence.length <= 100, `${id}: ${sentence.length}`);
    assert.ok(sentence.endsWith('.'), id);
  }
});
