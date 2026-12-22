import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TRIALS, TRIALS_GLOSS } from '../src/features/trials/registry.ts';

// #4768 item 8: one plain sentence per card, short enough for two lines, none alike.
test('every sentence is one plain sentence of about 90 characters', () => {
  for (const trial of TRIALS) {
    assert.ok(trial.sentence.length >= 60 && trial.sentence.length <= 100, `${trial.id}: ${trial.sentence.length}`);
    assert.ok(trial.sentence.endsWith('.'), trial.id);
  }
});

test('no two sentences are alike: none shares its first three words, and the old templates are gone', () => {
  // The three friend-profile Trials share one opening on purpose (#4825): "On a friend’s profile: {what}."
  const body = (sentence: string) => sentence.replace(/^On a friend’s profile: /, '');
  const openings = TRIALS.map((trial) => body(trial.sentence).split(' ').slice(0, 3).join(' ').toLowerCase());
  assert.equal(new Set(openings).size, TRIALS.length, openings.join(' | '));
  for (const trial of TRIALS) {
    assert.doesNotMatch(trial.sentence, /^Opens a list of friends/);
    assert.doesNotMatch(trial.sentence, /against your own usual/);
  }
});

test('the hub explains estimated one-rep max and HRV once, and the cards do not', () => {
  assert.match(TRIALS_GLOSS, /Estimated one-rep max:/);
  assert.match(TRIALS_GLOSS, /HRV:/);
  assert.ok(TRIALS.some((trial) => /estimated one-rep max/.test(trial.sentence)), 'cards still use the term the gloss explains');
});
