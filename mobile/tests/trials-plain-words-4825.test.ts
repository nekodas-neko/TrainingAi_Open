import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { TRIALS, TRIALS_GLOSS, trialById } from '../src/features/trials/registry.ts';

// #4825: plain words, one name per thing. Names and sentences change; ids (and so switches and saved values) do not.
const screens = new URL('../src/features/trials/screens/', import.meta.url);
const screenFile = (file: string) => readFileSync(new URL(file, screens), 'utf8');

test('the renamed Trials keep their ids and take the audit’s names', () => {
  const names: Record<string, string> = {
    streaks: 'Streaks beyond lifting',
    'best-time': 'Training time and strength',
    'session-length': 'How long each session runs',
    'food-sources': 'Where your protein and fibre come from',
    'recomp-lens': 'Body change lens',
  };
  for (const [id, name] of Object.entries(names)) assert.equal(trialById(id)?.name, name, id);
});

test('each renamed Trial’s screen, and its status line, carry the hub name', () => {
  const files: Record<string, string> = {
    streaks: 'StreaksTrialScreen.tsx',
    'best-time': 'BestTimeTrialScreen.tsx',
    'session-length': 'SessionLengthTrialScreen.tsx',
    'food-sources': 'FoodSourcesTrialScreen.tsx',
    'recomp-lens': 'RecompLensTrialScreen.tsx',
    'friends-challenges': 'FriendChallengesTrialScreen.tsx',
    'friends-reactions': 'FriendReactionsTrialScreen.tsx',
    'friends-milestones': 'FriendsMilestonesTrialScreen.tsx',
    'race-times': 'RaceTimesTrialScreen.tsx',
    'program-follow': 'ProgramFollowTrialScreen.tsx',
    'programs-sent': 'ProgramsSentTrialScreen.tsx',
    'before-you-send': 'BeforeYouSendTrialScreen.tsx',
    'trainee-pipeline': 'TraineePipelineTrialScreen.tsx',
    'who-sees-what': 'WhoSeesWhatTrialScreen.tsx',
    'day-notes': 'DayNotesTrialScreen.tsx',
    'program-week-fit': 'ProgramWeekFitTrialScreen.tsx',
    'friends-meals-protein': 'FriendsMealsProteinTrialScreen.tsx',
    'zone-anchors': 'ZoneAnchorsTrialScreen.tsx',
    'zones-by-day': 'ZonesByDayTrialScreen.tsx',
    'other-cardio': 'OtherCardioTrialScreen.tsx',
  };
  for (const [id, file] of Object.entries(files)) {
    const name = trialById(id)!.name;
    const text = screenFile(file);
    assert.ok(text.includes(`title="${name}"`), `${file} title`);
    assert.ok(text.includes(`label="${name}"`), `${file} status label (TalkBack says the screen's name)`);
  }
});

test('the hub and the screens do not use words the hub does not explain', () => {
  for (const trial of TRIALS) assert.doesNotMatch(trial.sentence, /median|DOTS points|Recomp/i, trial.id);
  assert.match(TRIALS_GLOSS, /Median:/);
  assert.match(TRIALS_GLOSS, /DOTS:/);
  for (const file of readdirSync(screens)) assert.doesNotMatch(screenFile(file), /est\. 1RM|DOTS points|Pause the ledger/, file);
});

test('the three friend-profile Trials share one sentence shape, and the pace planner reads in one go', () => {
  for (const id of ['collection-compare', 'lift-compare', 'together-days']) assert.match(trialById(id)!.sentence, /^On a friend’s profile: /, id);
  assert.match(trialById('pace-planner')!.sentence, /^Type a distance and one of goal time, pace or speed\. It works out the other two/);
});

test('Sleep debt, Streak watch and the quiet subtitles say one thing each', () => {
  assert.match(trialById('sleep-debt')!.sentence, /running debt/);
  assert.doesNotMatch(trialById('sleep-debt')!.sentence, /gap|ledger/);
  assert.doesNotMatch(trialById('streak-watch')!.sentence, /best streak/);
  assert.doesNotMatch(trialById('friends-week')!.sentence, /longest streaks/);
  assert.match(screenFile('SleepDebtTrialScreen.tsx'), /Pause counting \(illness or travel\)/);
  for (const file of ['PlateLoaderTrialScreen.tsx', 'WarmUpLadderTrialScreen.tsx']) assert.match(screenFile(file), /subtitle="Trial · calculator"/);
  assert.match(screenFile('YourMonthTrialScreen.tsx'), /subtitle="Trial · this month and last"/);
  assert.match(screenFile('ChecklistTrialScreen.tsx'), /subtitle="Trial · today"/);
  assert.match(screenFile('WeeklyRealityCheckTrialScreen.tsx'), /last 2 weeks/);
});
