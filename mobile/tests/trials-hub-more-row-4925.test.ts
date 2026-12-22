import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { TRIALS } from '../src/features/trials/registry.ts';
import { hubSubtitle, moreTrialsLine, sameOnCount } from '../src/features/trials/data/hub-list.ts';
import { defaultTrialState } from '../src/features/trials/data/trial-state.ts';

// #4925: the Trials row on More says how many are on, with the hub header's own counts.
const more = readFileSync(new URL('../src/features/settings/screens/MoreScreen.tsx', import.meta.url), 'utf8');

test('More’s line and the hub header count the same', () => {
  const state = defaultTrialState();
  state['race-times'] = { ...state['race-times'], on: true };
  assert.equal(moreTrialsLine(state), `1 on · ${TRIALS.length} to try`);
  assert.equal(hubSubtitle(state), `1 on of ${TRIALS.length} to try`);
  assert.equal(moreTrialsLine(null), `${TRIALS.length} to try`, 'nothing claimed before the switches are read');
});

test('More draws it under Trials in the accent colour, in place of the old line', () => {
  const row = more.slice(more.indexOf('title="Trials"'), more.indexOf('onPress={openTrials}'));
  assert.match(row, /subtitle=\{moreTrialsLine\(trials\)\}/);
  assert.match(row, /subtitleColor=\{theme\.colors\.brandText\}/);
  assert.doesNotMatch(more, /Features to try/);
  assert.match(more, /useTrials\(sameOnCount\)/);
});

test('More re-draws for a switch, not for a note', () => {
  const state = defaultTrialState();
  const noted = { ...state, 'race-times': { ...state['race-times'], note: 'Made up.' } };
  const on = { ...state, 'race-times': { ...state['race-times'], on: true } };
  assert.equal(sameOnCount(state, noted), true);
  assert.equal(sameOnCount(state, on), false);
});
