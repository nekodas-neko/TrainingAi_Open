import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { TRIALS } from '../src/features/trials/registry.ts';
import { DOTS_GLOSS, E1RM_GLOSS, HRV_GLOSS } from '../src/features/trials/data/terms.ts';
import { BIG_THREE_BASIS } from '../src/features/trials/data/big-three.ts';
import { TARGETS_NOTE } from '../src/features/trials/data/lift-targets.ts';
import { CREW_NOTE } from '../src/features/trials/data/crew-totals.ts';
import { TAGGED_NOTE } from '../src/features/trials/data/tagged-mornings.ts';
import { TONIGHT_NOTE } from '../src/features/trials/data/tonight-lifts.ts';

// #4981: a Trial whose name or sentence uses HRV, estimated one-rep max or DOTS says what it means on its
// own screen. The hub's rows are unchanged.
const TERMS = [
  { used: /HRV/, gloss: HRV_GLOSS, name: 'HRV_GLOSS' },
  { used: /one-rep max/i, gloss: E1RM_GLOSS, name: 'E1RM_GLOSS' },
  { used: /DOTS/, gloss: DOTS_GLOSS, name: 'DOTS_GLOSS' },
] as const;
const src = (path: string) => readFileSync(new URL(`../src/features/trials/${path}`, import.meta.url), 'utf8');

/** Where each Trial's words are: the screen source, or a note the screen shows. */
const SHOWN: Record<string, { files?: string[]; note?: [string, string] }> = {
  'behaviour-insights': { files: ['screens/BehaviourInsightsTrialScreen.tsx'] },
  'lift-compare': { files: ['screens/LiftCompareTrialScreen.tsx', 'components/FriendCompareSections.tsx'] },
  'last-meal': { files: ['screens/LastMealTrialScreen.tsx'] },
  'late-sessions': { files: ['screens/LateSessionsTrialScreen.tsx'] },
  'before-records': { files: ['screens/BeforeRecordsTrialScreen.tsx'] },
  'friends-tonight-lifts': { note: [TONIGHT_NOTE, 'TONIGHT_NOTE'] },
  'tagged-mornings': { note: [TAGGED_NOTE, 'TAGGED_NOTE'] },
  'crew-totals': { note: [CREW_NOTE, 'CREW_NOTE'] },
};

test('every Trial that names one of the terms explains it where it is used', () => {
  for (const trial of TRIALS) {
    for (const term of TERMS) {
      if (!term.used.test(`${trial.name} ${trial.sentence}`)) continue;
      const where = SHOWN[trial.id];
      assert.ok(where, `${trial.id} uses a term and is not listed here`);
      if (where.note) {
        const [text, constant] = where.note;
        assert.ok(text.includes(term.gloss), `${constant} does not explain ${term.name}`);
      }
      for (const file of where.files ?? []) {
        assert.ok(src(file).includes(`{${term.name}}`), `${file} does not show ${term.name}`);
      }
    }
  }
});

test('the hub rows carry no gloss', () => {
  for (const trial of TRIALS) for (const term of TERMS) assert.equal(trial.sentence.includes(term.gloss), false);
});

// #4612: joined screens took over the lines the old screens carried. Their names no longer say the term.
test('the joined screens still explain the terms the Trials they replaced did', () => {
  for (const [file, constants] of [
    ['screens/MainLiftsTrialScreen.tsx', ['E1RM_GLOSS']],
    ['screens/DeloadTrialScreen.tsx', ['E1RM_GLOSS', 'HRV_GLOSS']],
    ['components/SexQuestion.tsx', ['DOTS_GLOSS']],
  ] as const) {
    for (const constant of constants) assert.ok(src(file).includes(`{${constant}}`), `${file} does not show ${constant}`);
  }
  for (const note of [BIG_THREE_BASIS, TARGETS_NOTE]) assert.ok(note.includes(E1RM_GLOSS));
  assert.ok(BIG_THREE_BASIS.includes(DOTS_GLOSS));
});
