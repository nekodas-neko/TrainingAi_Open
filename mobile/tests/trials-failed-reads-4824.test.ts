import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { ESTIMATES_UNREADABLE_NOTE, estimatesUnreadable } from '../src/features/trials/data/plates-trial.ts';
import { PROTEIN_RETRY, proteinStatusError } from '../src/features/trials/data/protein-meals.ts';
import { unreadReason } from '../src/features/trials/data/streaks-trial.ts';
import { COMPARE_FAILED } from '../src/features/trials/data/friend-compare.ts';

const src = (path: string) => readFileSync(new URL(`../src/features/trials/${path}`, import.meta.url), 'utf8');

test('plate loader and warm-up ladder: a failed records read is told, not only the library read', () => {
  assert.equal(estimatesUnreadable({ error: 'x', data: null }, { error: null, data: {} }), true, 'records failed');
  assert.equal(estimatesUnreadable({ error: null, data: {} }, { error: 'x', data: null }), true, 'library failed');
  assert.equal(estimatesUnreadable({ error: 'x', data: {} }, { error: null, data: {} }), false, 'a held copy still shows');
  for (const screen of ['PlateLoader', 'WarmUpLadder']) {
    const text = src(`screens/${screen}TrialScreen.tsx`);
    assert.match(text, /estimatesUnreadable\(records, library\)/, screen);
    assert.match(text, /<InlineRetry message=\{ESTIMATES_UNREADABLE_NOTE\} onRetry=\{refresh\}/, screen);
  }
  assert.match(ESTIMATES_UNREADABLE_NOTE, /could not be loaded/);
});

test('protein by meal: the status icon, the pull-to-refresh and the three retries tell the truth', () => {
  assert.equal(proteinStatusError({ missingDays: 2 }, true), 'Some days could not be read');
  assert.equal(proteinStatusError({ missingDays: 0 }, false), 'Some days could not be read');
  assert.equal(proteinStatusError({ missingDays: 0 }, true), null);
  assert.equal(proteinStatusError(null, false), null);
  assert.equal(new Set(Object.values(PROTEIN_RETRY)).size, 3, 'no two buttons read the same');
  const text = src('screens/ProteinByMealTrialScreen.tsx');
  assert.doesNotMatch(text, /busy=\{false\}/);
  assert.doesNotMatch(text, /error=\{null\}/);
  assert.doesNotMatch(text, /refreshing=\{false\}/);
  assert.doesNotMatch(text, /title="Retry"/);
});

test('training others: a failed programs read is not "no programs yet"', () => {
  const build = src('components/TrainerBuild.tsx');
  assert.match(build, /\{!loading && !failed && mine\.length === 0 &&/);
  assert.match(build, /failed && mine\.length === 0[\s\S]*InlineRetry/);
  assert.match(src('screens/TrainingOthersTrialScreen.tsx'), /failed=\{!!programs\.error && !programs\.data\}/);
});

test('strength levels and big-three: a failed profile read is not the question of which table', () => {
  for (const screen of ['StrengthLevels', 'BigThreeDots']) {
    const text = src(`screens/${screen}TrialScreen.tsx`);
    const failedAt = text.indexOf('phone.failed || (!!profile.error && !profile.data)');
    const askAt = text.indexOf(') : askSex ? (');
    assert.ok(failedAt > 0 && askAt > failedAt, `${screen}: the failed card comes before the question`);
  }
});

test('big-three: a failed lift-history read is told, not "log a weigh-in"', () => {
  const text = src('screens/BigThreeDotsTrialScreen.tsx');
  const failedAt = text.indexOf('failed.length > 0 ? (');
  const noPointAt = text.indexOf('title="No point to show yet"');
  assert.ok(failedAt > 0 && failedAt < noPointAt);
});

test('streaks: every streak unavailable shows its reasons, with a Retry button', () => {
  const text = src('screens/StreaksTrialScreen.tsx');
  assert.match(text, /result\.chips\.length > 0 \|\| result\.missing\.length > 0/);
  assert.match(text, /failed\.length > 0 \? <InlineRetry/);
  assert.equal(unreadReason('sleep', 'Sleep', ['sleep']), 'Sleep: couldn’t read your sleep.');
});

test('checklist: no failed card that cannot be reached', () => {
  assert.doesNotMatch(src('screens/ChecklistTrialScreen.tsx'), /Couldn’t open your list/);
});

test('no "pull down to retry" and no "close and open again" without a Retry button', () => {
  assert.doesNotMatch(COMPARE_FAILED, /open it again|Pull down/);
  const files = [
    'screens/SupplementAdherenceTrialScreen.tsx',
    'components/ChallengeCards.tsx',
    'components/TrainerReceived.tsx',
    'components/FriendCompareSections.tsx',
    'data/streaks-trial.ts',
    'data/friend-compare.ts',
  ];
  for (const file of files) assert.doesNotMatch(src(file), /Pull down to (retry|try again|refresh)|open it again to retry/, file);
  assert.match(src('screens/SupplementAdherenceTrialScreen.tsx'), /InlineRetry message="Couldn’t load this supplement’s days\."/);
  assert.match(src('components/ChallengeCards.tsx'), /InlineRetry message="Couldn’t load the scoreboard\."/);
  assert.equal((src('components/FriendCompareSections.tsx').match(/<CompareFailed onRetry=/g) ?? []).length, 3);
});
