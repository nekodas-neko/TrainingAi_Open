import type { MoreDetail } from '../../app/navigation/tabs.ts';

/**
 * The trials: features the owner can try before they join the app (#4612). A new trial is one entry
 * here and one screen. Every trial starts off, reads only what the app already reads, and writes
 * nothing but the hub's own switch and note on this phone.
 */
export type TrialScreen = Extract<MoreDetail, `more-trial-${string}`>;

export type TrialDef = {
  id: string;
  name: string;
  /** What it does, in one plain sentence. */
  sentence: string;
  /** The screen the hub opens when it is on. */
  screen: TrialScreen;
};

export const TRIALS = [
  {
    id: 'movement-balance',
    name: 'Movement balance',
    sentence: 'Your hard sets from the last four weeks split into push, pull and legs, and upper and lower body.',
    screen: 'more-trial-movement',
  },
  {
    id: 'friends-pr-wall',
    name: 'Friends’ PR wall',
    sentence: 'The latest personal records from your friends, which you can narrow to one exercise.',
    screen: 'more-trial-pr-wall',
  },
  {
    id: 'tape-measurements',
    name: 'Tape measurements',
    sentence: 'A chart over time for each tape measurement you have saved: waist, chest, arm, thigh, hip and neck.',
    screen: 'more-trial-tape',
  },
  {
    id: 'behaviour-insights',
    name: 'Behaviour insights',
    sentence:
      'Days with more steps, water or protein than your own usual, set against the next morning’s resting heart rate and HRV over the last 90 days.',
    screen: 'more-trial-behaviour',
  },
  {
    id: 'self-experiments',
    name: 'Self-experiments',
    sentence: 'Try one change for 14 days and see the 14 days before it beside the 14 days during.',
    screen: 'more-trial-experiment',
  },
  {
    id: 'strength-levels',
    name: 'Strength levels',
    sentence: 'Where each of your main lifts sits, from Beginner to Elite, against your body weight, and the way to the next level.',
    screen: 'more-trial-strength',
  },
  {
    id: 'your-month',
    name: 'Your month',
    sentence: 'This month so far, or last month, in a few figures you can share as text.',
    screen: 'more-trial-month',
  },
  {
    id: 'training-others',
    name: 'Training others',
    sentence:
      'Ask a friend to be your trainee, build them a program from one of yours, or see the programs a trainer has sent you.',
    screen: 'more-trial-trainer',
  },
  {
    id: 'friends-week',
    name: 'Friends’ week',
    sentence: 'This week among your friends: who trained most, who set records, the longest streaks and where you stand.',
    screen: 'more-trial-friends-week',
  },
  {
    id: 'streak-watch',
    name: 'Streak watch',
    sentence: 'Each friend’s best streak and how long ago they last trained.',
    screen: 'more-trial-streak-watch',
  },
  {
    id: 'collection-compare',
    name: 'Collection side by side',
    sentence: 'Opens a list of friends; the comparison is on each friend’s profile: the achievements and trophies you both have and the ones only one of you has.',
    screen: 'more-trial-collection',
  },
  {
    id: 'lift-compare',
    name: 'Lift compare',
    sentence: 'Opens a list of friends; the comparison is on each friend’s profile: the exercises you both log with each of your best estimated one-rep maxes side by side.',
    screen: 'more-trial-lifts',
  },
  {
    id: 'plate-loader',
    name: 'Plate loader',
    sentence: 'The plates on each side for a target weight, and a table of percent of a one-rep max for 3 to 10 reps, in kilograms or pounds.',
    screen: 'more-trial-plates',
  },
  {
    id: 'sleep-regularity',
    name: 'Sleep regularity',
    sentence: 'How much your bedtime and wake time vary over the last 14 nights, in one plain figure each.',
    screen: 'more-trial-sleep-regularity',
  },
  {
    id: 'protein-by-meal',
    name: 'Protein by meal',
    sentence: 'Today’s and this week’s protein in each meal as bars, and how many meals reached an amount you set.',
    screen: 'more-trial-protein',
  },
  {
    id: 'friends-reactions',
    name: 'Friends’ reactions',
    sentence:
      'Opens the list of who cheered yours; the cheer button itself is in Friends, then Activity, on a friend’s record or finished workout. A count of new ones shows on Friends.',
    screen: 'more-trial-reactions',
  },
  {
    id: 'friends-challenges',
    name: 'Friends’ challenges',
    sentence:
      'A 7-day challenge with one or a few friends on workout sessions or lifting volume: they accept, a scoreboard runs, and a result card with a rematch follows.',
    screen: 'more-trial-challenges',
  },
  {
    id: 'streaks',
    name: 'Streaks beyond lifting',
    sentence: 'Streaks for hitting your protein target, sleeping 7 hours or more and hitting your steps goal, with missed days allowed.',
    screen: 'more-trial-streaks',
  },
  {
    id: 'race-times',
    name: 'Race times and paces',
    sentence: 'Predicted 5 km, 10 km and half-marathon times from your best recent run, and the pace for each training zone.',
    screen: 'more-trial-race-times',
  },
  {
    id: 'weekly-reality-check',
    name: 'Weekly reality check',
    sentence:
      'The last complete week beside the one before: your weight trend, your average logged intake and the days logging was marked complete.',
    screen: 'more-trial-weekly-reality-check',
  },
  {
    id: 'rep-range-records',
    name: 'Rep-range records',
    sentence:
      'For one main lift, the heaviest weight you lifted at 1 to 12 reps with its date, and which of those you set in the last 30 days.',
    screen: 'more-trial-rep-records',
  },
  {
    id: 'record-age',
    name: 'Time since each record',
    sentence: 'Your main lifts sorted by how many days it has been since their best estimated one-rep max, with the best and its date.',
    screen: 'more-trial-record-age',
  },
  {
    id: 'sleep-debt',
    name: 'Sleep debt',
    sentence:
      'You type how much sleep you aim for; the last 7 and 14 nights then show as one running gap to that target, with a pause for illness or travel.',
    screen: 'more-trial-sleep-debt',
  },
  {
    id: 'weekday-weekend',
    name: 'Weekday versus weekend',
    sentence:
      'The last 8 weeks split into Monday to Friday and Saturday to Sunday, comparing your average logged calories and protein (days marked complete), steps, sleep time and bedtime.',
    screen: 'more-trial-weekday-weekend',
  },
  {
    id: 'supplement-adherence',
    name: 'Supplement adherence',
    sentence:
      'A 30-day grid for each supplement you use that shows each day as taken, missed or not scheduled, with a count such as taken 26 of 30 days.',
    screen: 'more-trial-supplement-adherence',
  },
  {
    id: 'deload-lookback',
    name: 'Deload look-back',
    sentence:
      'Your past deload weeks, planned and early, each with the best estimated one-rep max of your main lifts and your resting heart rate and HRV in the 2 weeks before and the 2 weeks after.',
    screen: 'more-trial-deload-lookback',
  },
  {
    id: 'readiness-lifts',
    name: 'Readiness and lifts',
    sentence:
      'Your lifting days of the last 180 days grouped by that morning’s readiness band, with how strong your lifts were against your own usual and your average set heart rate in each.',
    screen: 'more-trial-readiness-lifts',
  },
  {
    id: 'best-time',
    name: 'Best time to train',
    sentence:
      'Your completed sessions of the last 180 days grouped by the time of day you started and by weekday, with how strong your lifts were against your own usual and your average set heart rate in each.',
    screen: 'more-trial-best-time',
  },
  {
    id: 'last-meal',
    name: 'Last meal to bedtime',
    sentence:
      'The last 30 nights grouped by the gap between your last food and falling asleep (under 2 hours, 2 to 4 hours, over 4 hours), with the time to fall asleep, your lowest heart rate and HRV in each.',
    screen: 'more-trial-last-meal',
  },
  {
    id: 'best-efforts',
    name: 'Best efforts',
    sentence:
      'Your fastest 1 km and 5 km inside a run over the last 90 days, as the bests you set along the way, each with its date and run, and a note when one is new this month.',
    screen: 'more-trial-best-efforts',
  },
  {
    id: 'recomp-lens',
    name: 'Recomp lens',
    sentence:
      'The change in your weight, waist and, when you weigh in on a scale, fat-free mass and skeletal muscle over the last 8 and 12 weeks, side by side.',
    screen: 'more-trial-recomp-lens',
  },
  {
    id: 'together-days',
    name: 'Together days',
    sentence:
      'Opens a list of friends; on each friend’s profile it shows the days in the last 8 weeks you both trained, and how many times that was.',
    screen: 'more-trial-together-days',
  },
  {
    id: 'training-days',
    name: 'Training days versus rest days',
    sentence:
      'Your last 8 weeks split into days you lifted or logged a run and days you did neither, with your logged calories and protein, steps, sleep that night and next-morning HRV and resting heart rate in each.',
    screen: 'more-trial-training-days',
  },
  {
    id: 'volume-records',
    name: 'Volume records',
    sentence:
      'For each main lift, your best single set, your best session by total volume and the most reps in one set, each with its date and the last 30 days marked.',
    screen: 'more-trial-volume-records',
  },
  {
    id: 'data-coverage',
    name: 'Data coverage',
    sentence:
      'For the last 30 days, how many days have each thing the other Trials lean on (food logging marked complete, a weigh-in, a measured night’s sleep, an evening check-in, heart rate on lifting sessions), and whether they have the days those Trials need.',
    screen: 'more-trial-data-coverage',
  },
  {
    id: 'eating-window',
    name: 'Eating window',
    sentence:
      'For the last 30 days you marked complete, the time of your first and last food and the gap between them, with the medians on lifting days and other days.',
    screen: 'more-trial-eating-window',
  },
  {
    id: 'session-time',
    name: 'Where the session time goes',
    sentence:
      'For your last 20 lifting sessions, the minutes under load, resting between sets, between exercises and everything else, with medians, and each lift’s median rest beside the rest you planned.',
    screen: 'more-trial-session-time',
  },
  {
    id: 'run-pacing',
    name: 'Run pacing',
    sentence:
      'For your last 20 runs of 3 km or more, the pace of the first half and the second half, the difference, how many were faster in the second half, and each run’s elevation gain beside it.',
    screen: 'more-trial-run-pacing',
  },
] as const satisfies readonly TrialDef[];

export type TrialId = (typeof TRIALS)[number]['id'];

export const TRIAL_IDS: readonly TrialId[] = TRIALS.map((trial) => trial.id);

export function trialById(id: string): (typeof TRIALS)[number] | null {
  return TRIALS.find((trial) => trial.id === id) ?? null;
}

/** The line at the top of the hub. */
export const TRIALS_INTRO =
  'These are features to try. They do not change your plan, your scores or anything you have logged.';

/** Under the intro: where the notes and choices live. */
export const TRIALS_LOCAL_ONLY = 'Notes and choices here are kept on this phone only.';
