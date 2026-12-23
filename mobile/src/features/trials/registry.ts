import type { MoreDetail } from '../../app/navigation/tabs.ts';

/**
 * The trials: features the owner can try before they join the app (#4612). A new trial is one entry
 * here (with its group and the date added) and one screen. Every trial starts off, reads only what the app already reads, and writes
 * nothing but the hub's own switch and note on this phone.
 */
export type TrialScreen = Extract<MoreDetail, `more-trial-${string}`>;

/** The hub's groups, in the order it lists them (#4925). Every Trial is in exactly one. */
export const TRIAL_GROUPS = [
  { id: 'lifting', name: 'Lifting and plans' },
  { id: 'running', name: 'Running and cardio' },
  { id: 'sleep', name: 'Sleep and recovery' },
  { id: 'food', name: 'Food' },
  { id: 'body', name: 'Body and habits' },
  { id: 'friends', name: 'Friends' },
  { id: 'trainers', name: 'Trainers' },
] as const;

export type TrialGroupId = (typeof TRIAL_GROUPS)[number]['id'];

export type TrialDef = {
  id: string;
  name: string;
  /** What it does, in one plain sentence. */
  sentence: string;
  /** The screen the hub opens when it is on. */
  screen: TrialScreen;
  group: TrialGroupId;
  /** The date it was added, `yyyy-MM-dd`. */
  added: string;
};

export const TRIALS = [
  {
    id: 'friends-pr-wall',
    name: 'Friends’ PR wall',
    sentence: 'Your friends’ latest personal records, which you can narrow down to a single exercise.',
    screen: 'more-trial-pr-wall',
    group: 'friends',
    added: '2026-12-12',
  },
  {
    id: 'tape-measurements',
    name: 'Tape measurements',
    sentence: 'A chart for each tape measurement you have saved, from waist to neck.',
    screen: 'more-trial-tape',
    group: 'body',
    added: '2026-12-12',
  },
  {
    id: 'behaviour-insights',
    name: 'Behaviour insights',
    sentence: 'Whether more steps, water or protein than usual shows in next-morning resting heart rate and HRV.',
    screen: 'more-trial-behaviour',
    group: 'body',
    added: '2026-12-12',
  },
  {
    id: 'self-experiments',
    name: 'Self-experiments',
    sentence: 'Change one thing for 14 days and set it beside the 14 days before.',
    screen: 'more-trial-experiment',
    group: 'body',
    added: '2026-12-12',
  },
  {
    id: 'main-lifts',
    name: 'Main lifts',
    sentence: 'Each main lift’s best, level, target and records at each rep count, with the big-three total.',
    screen: 'more-trial-main-lifts',
    group: 'lifting',
    added: '2026-12-22',
  },
  {
    id: 'your-month',
    name: 'Your month',
    sentence: 'This month or last month in a few figures you can share as text.',
    screen: 'more-trial-month',
    group: 'body',
    added: '2026-12-13',
  },
  {
    id: 'training-others',
    name: 'Training others',
    sentence: 'Invite a trainee, build them a program from one of yours, or open what a trainer sent you.',
    screen: 'more-trial-trainer',
    group: 'trainers',
    added: '2026-12-12',
  },
  {
    id: 'friends-week',
    name: 'Friends’ week',
    sentence: 'Who trained most this week, who set records, each friend’s streak and where you stand.',
    screen: 'more-trial-friends-week',
    group: 'friends',
    added: '2026-12-13',
  },
  {
    id: 'streak-watch',
    name: 'Streak watch',
    sentence: 'Each friend’s streak, and how long ago they last trained, from their activity feed.',
    screen: 'more-trial-streak-watch',
    group: 'friends',
    added: '2026-12-13',
  },
  {
    id: 'collection-compare',
    name: 'Collection side by side',
    sentence: 'On a friend’s profile: the achievements and trophies you share and the ones only one of you has.',
    screen: 'more-trial-collection',
    group: 'friends',
    added: '2026-12-13',
  },
  {
    id: 'lift-compare',
    name: 'Lift compare',
    sentence: 'On a friend’s profile: your best estimated one-rep maxes side by side on shared lifts.',
    screen: 'more-trial-lifts',
    group: 'friends',
    added: '2026-12-13',
  },
  {
    id: 'plates-and-warm-up',
    name: 'Plates and warm-up',
    sentence: 'Plates per side, warm-up sets and a percent-of-one-rep-max table for a working weight, in kg or lb.',
    screen: 'more-trial-plates-and-warm-up',
    group: 'lifting',
    added: '2026-12-22',
  },
  {
    id: 'sleep-regularity',
    name: 'Sleep regularity',
    sentence: 'How much your bedtime and wake time vary over the last 14 nights.',
    screen: 'more-trial-sleep-regularity',
    group: 'sleep',
    added: '2026-12-13',
  },
  {
    id: 'protein-by-meal',
    name: 'Protein by meal',
    sentence: 'Protein in each meal today and this week, and how many meals reached your amount.',
    screen: 'more-trial-protein',
    group: 'food',
    added: '2026-12-13',
  },
  {
    id: 'friends-reactions',
    name: 'Friends’ reactions',
    sentence: 'Who cheered your records and workouts. You cheer from a friend’s item in Friends.',
    screen: 'more-trial-reactions',
    group: 'friends',
    added: '2026-12-14',
  },
  {
    id: 'friends-challenges',
    name: 'Friends’ challenges',
    sentence: 'A 7-day challenge with friends on sessions or lifting volume, with a scoreboard and a rematch.',
    screen: 'more-trial-challenges',
    group: 'friends',
    added: '2026-12-14',
  },
  {
    id: 'streaks',
    name: 'Streaks beyond lifting',
    sentence: 'Streaks for your protein target, 7 hours of sleep and your steps goal, with missed days allowed.',
    screen: 'more-trial-streaks',
    group: 'body',
    added: '2026-12-13',
  },
  {
    id: 'race-times',
    name: 'Race times and paces',
    sentence: 'Predicted 5 km, 10 km and half-marathon times from a recent best run, and zone paces.',
    screen: 'more-trial-race-times',
    group: 'running',
    added: '2026-12-13',
  },
  {
    id: 'weekly-reality-check',
    name: 'Weekly reality check',
    sentence: 'Last week beside the week before: weight trend, average intake and complete logging days.',
    screen: 'more-trial-weekly-reality-check',
    group: 'body',
    added: '2026-12-14',
  },
  {
    id: 'sleep-debt',
    name: 'Sleep debt',
    sentence: 'Set a sleep target for a running debt over the last 7 and 14 nights, pausable for illness or travel.',
    screen: 'more-trial-sleep-debt',
    group: 'sleep',
    added: '2026-12-15',
  },
  {
    id: 'weekday-weekend',
    name: 'Weekday versus weekend',
    sentence: 'Weekdays against weekends over 8 weeks: calories, protein, steps, sleep and bedtime.',
    screen: 'more-trial-weekday-weekend',
    group: 'body',
    added: '2026-12-15',
  },
  {
    id: 'supplement-adherence',
    name: 'Supplement adherence',
    sentence: 'A 30-day grid for each supplement showing taken, missed and unscheduled days, with a count.',
    screen: 'more-trial-supplement-adherence',
    group: 'food',
    added: '2026-12-15',
  },
  {
    id: 'deload',
    name: 'Deload',
    sentence: 'Your next deload at your pace, the next 8 weeks, and 2 weeks either side of past ones.',
    screen: 'more-trial-deload',
    group: 'lifting',
    added: '2026-12-22',
  },
  {
    id: 'lift-factors',
    name: 'What moves my lifts',
    sentence: 'How your lifts ran by that morning’s readiness, by start time and by weekday.',
    screen: 'more-trial-lift-factors',
    group: 'lifting',
    added: '2026-12-22',
  },
  {
    id: 'last-meal',
    name: 'Last meal to bedtime',
    sentence: 'Nights grouped by the gap from last food to sleep, with time to fall asleep, heart rate and HRV.',
    screen: 'more-trial-last-meal',
    group: 'sleep',
    added: '2026-12-15',
  },
  {
    id: 'best-efforts',
    name: 'Best efforts',
    sentence: 'Your fastest 1 km and 5 km inside a run over the last 90 days, each with its date and run.',
    screen: 'more-trial-best-efforts',
    group: 'running',
    added: '2026-12-15',
  },
  {
    id: 'recomp-lens',
    name: 'Body change lens',
    sentence: 'Weight, waist and, on a scale, lean mass and muscle over 8 and 12 weeks, side by side.',
    screen: 'more-trial-recomp-lens',
    group: 'body',
    added: '2026-12-15',
  },
  {
    id: 'together-days',
    name: 'Together days',
    sentence: 'On a friend’s profile: the days in the last 8 weeks you both trained, and how many.',
    screen: 'more-trial-together-days',
    group: 'friends',
    added: '2026-12-15',
  },
  {
    id: 'training-days',
    name: 'Training days versus rest days',
    sentence: 'Lifting and run days against rest days over 8 weeks: food, steps, sleep and recovery.',
    screen: 'more-trial-training-days',
    group: 'body',
    added: '2026-12-15',
  },
  {
    id: 'data-coverage',
    name: 'Data coverage',
    sentence: 'How many of the last 30 days have the data the other Trials need, and which fall short.',
    screen: 'more-trial-data-coverage',
    group: 'body',
    added: '2026-12-15',
  },
  {
    id: 'eating-window',
    name: 'Eating window',
    sentence: 'Your first and last food of the day over 30 days, with the gap and typical times by day type.',
    screen: 'more-trial-eating-window',
    group: 'food',
    added: '2026-12-15',
  },
  {
    id: 'session-timing',
    name: 'Session time',
    sentence: 'How long each program session usually runs against its budget, and where the time goes.',
    screen: 'more-trial-session-timing',
    group: 'lifting',
    added: '2026-12-22',
  },
  {
    id: 'run-pacing',
    name: 'Run pacing',
    sentence: 'First-half against second-half pace across your last 20 runs, with elevation gain.',
    screen: 'more-trial-run-pacing',
    group: 'running',
    added: '2026-12-15',
  },
  {
    id: 'food-sources',
    name: 'Where your protein and fibre come from',
    sentence: 'The ten foods that gave the most protein, and then fibre, over 30 days, with their shares.',
    screen: 'more-trial-food-sources',
    group: 'food',
    added: '2026-12-15',
  },
  {
    id: 'nutrient-days',
    name: 'Other nutrients by day',
    sentence: 'Fibre, sugar, sodium and saturated fat in what you logged each day, and how many foods had a value.',
    screen: 'more-trial-nutrient-days',
    group: 'food',
    added: '2026-12-19',
  },
  {
    id: 'meal-slots',
    name: 'Calories by meal slot',
    sentence: 'The average calories in each of your meal slots, over the days you logged that slot.',
    screen: 'more-trial-meal-slots',
    group: 'food',
    added: '2026-12-19',
  },
  {
    id: 'route-repeats',
    name: 'Same-route repeats',
    sentence: 'Runs you repeat over the same route, grouped, with each run’s pace and average heart rate.',
    screen: 'more-trial-route-repeats',
    group: 'running',
    added: '2026-12-15',
  },
  {
    id: 'weigh-in-rhythm',
    name: 'Weigh-in rhythm',
    sentence: 'Each weigh-in against your week, by weekday and after lifting days, plus the day-to-day swing.',
    screen: 'more-trial-weigh-in-rhythm',
    group: 'body',
    added: '2026-12-15',
  },
  {
    id: 'run-mileage',
    name: 'Weekly run mileage',
    sentence: 'Kilometres, runs and longest run for each of your last 12 weeks, with the change on the week before.',
    screen: 'more-trial-run-mileage',
    group: 'running',
    added: '2026-12-16',
  },
  {
    id: 'cheer-queue',
    name: 'Cheer queue',
    sentence: 'Friends’ records and finished workouts from the past week that you haven’t cheered yet.',
    screen: 'more-trial-cheer-queue',
    group: 'friends',
    added: '2026-12-16',
  },
  {
    id: 'friends-milestones',
    name: 'Friends’ milestones',
    sentence: 'The next round number of workouts or weight lifted for you and each friend, and how far off.',
    screen: 'more-trial-friends-milestones',
    group: 'friends',
    added: '2026-12-16',
  },
  {
    id: 'program-follow',
    name: 'Program follow-through',
    sentence: 'Each program a trainer sent you, when it arrived and whether it is switched on. Only you see it.',
    screen: 'more-trial-program-follow',
    group: 'trainers',
    added: '2026-12-16',
  },
  {
    id: 'late-sessions',
    name: 'Late sessions and sleep',
    sentence: 'Evening sessions against the night that followed: time to sleep, sleep hours, heart rate and HRV.',
    screen: 'more-trial-late-sessions',
    group: 'sleep',
    added: '2026-12-16',
  },
  {
    id: 'before-records',
    name: 'Before your records',
    sentence: 'Each record from the last 90 days with the sleep, HRV and protein before it, and days of rest.',
    screen: 'more-trial-before-records',
    group: 'body',
    added: '2026-12-16',
  },
  {
    id: 'weekly-targets',
    name: 'Weekly targets',
    sentence: 'Set weekly targets for lifting sessions, run kilometres and food-logging days.',
    screen: 'more-trial-weekly-targets',
    group: 'body',
    added: '2026-12-16',
  },
  {
    id: 'day-notes',
    name: 'Notes and tags on days',
    sentence: 'Put a note and tags on a day or session, and see how tagged days differ from the rest.',
    screen: 'more-trial-day-notes',
    group: 'body',
    added: '2026-12-16',
  },
  {
    id: 'meals-around-training',
    name: 'Meals around training',
    sentence: 'Typical minutes from your last food to a session and from it to your next food, over 30 days.',
    screen: 'more-trial-meals-around-training',
    group: 'food',
    added: '2026-12-16',
  },
  {
    id: 'checklist',
    name: 'Pre-session checklist',
    sentence: 'A short list you write, ticked for today, under the session’s usual length, last food and sleep.',
    screen: 'more-trial-checklist',
    group: 'body',
    added: '2026-12-16',
  },
  {
    id: 'pace-planner',
    name: 'Run pace planner',
    sentence: 'Type a distance and one of goal time, pace or speed. It works out the other two, with splits.',
    screen: 'more-trial-pace-planner',
    group: 'running',
    added: '2026-12-16',
  },
  {
    id: 'bedtime-plan',
    name: 'Bedtime for tomorrow',
    sentence: 'Counts tomorrow’s wake time back over your own usual sleep hours and time to fall asleep.',
    screen: 'more-trial-bedtime',
    group: 'sleep',
    added: '2026-12-16',
  },
  {
    id: 'food-gap',
    name: 'Foods for the gap',
    sentence: 'The protein still to go today, and the foods you log whose usual portion comes closest to it.',
    screen: 'more-trial-food-gap',
    group: 'food',
    added: '2026-12-16',
  },
  {
    id: 'challenge-sizer',
    name: 'Challenge sizer',
    sentence: 'Pick a team week’s target from real figures: your recent weeks beside each friend’s week so far.',
    screen: 'more-trial-challenge-sizer',
    group: 'friends',
    added: '2026-12-16',
  },
  {
    id: 'programs-sent',
    name: 'Programs I have sent',
    sentence: 'Trainers: each trainee’s programs you sent, when, whether each is on and days since the last.',
    screen: 'more-trial-programs-sent',
    group: 'trainers',
    added: '2026-12-16',
  },
  {
    id: 'pre-session-foods',
    name: 'What I ate before my sessions',
    sentence: 'The foods you logged 1 to 4 hours before your last workouts of the next session, most often first.',
    screen: 'more-trial-pre-session-foods',
    group: 'food',
    added: '2026-12-17',
  },
  {
    id: 'whats-new',
    name: 'What’s new in the program I was sent',
    sentence: 'For a program a trainer sent you: sessions a week against your active one, and new exercises.',
    screen: 'more-trial-whats-new',
    group: 'trainers',
    added: '2026-12-17',
  },
  {
    id: 'friends-tonight-lifts',
    name: 'Friends’ numbers for tonight’s lifts',
    sentence: 'On your next planned session, your estimated one-rep max beside each friend’s on the same lift.',
    screen: 'more-trial-friends-tonight-lifts',
    group: 'friends',
    added: '2026-12-17',
  },
  {
    id: 'since-you-looked',
    name: 'Since you last looked',
    sentence: 'One line on what arrived since you last opened it: friends’ records and sessions, cheers, invites.',
    screen: 'more-trial-since-you-looked',
    group: 'friends',
    added: '2026-12-17',
  },
  {
    id: 'team-week-catch-up',
    name: 'Team week catch-up',
    sentence: 'On a running team week: what is left to the target, and about how much a day that takes.',
    screen: 'more-trial-team-week-catch-up',
    group: 'friends',
    added: '2026-12-17',
  },
  {
    id: 'team-week-result',
    name: 'Team week result',
    sentence: 'After a team week ends, its group result as a short text you can share, reached or not.',
    screen: 'more-trial-team-week-result',
    group: 'friends',
    added: '2026-12-17',
  },
  {
    id: 'program-week-fit',
    name: 'Week fit of a program I was sent',
    sentence: 'A program a trainer sent you: its weekdays beside the weekdays you trained in the last 4 weeks.',
    screen: 'more-trial-program-week-fit',
    group: 'trainers',
    added: '2026-12-17',
  },
  {
    id: 'friends-meals-protein',
    name: 'Friends’ meals by protein',
    sentence: 'Meals your friends chose to share, in one list by grams of protein for each 100 kcal.',
    screen: 'more-trial-friends-meals-protein',
    group: 'friends',
    added: '2026-12-17',
  },
  {
    id: 'before-you-send',
    name: 'Before you send',
    sentence: 'Trainers: pick one of your programs and see what sending it to a trainee will change or drop.',
    screen: 'more-trial-before-you-send',
    group: 'trainers',
    added: '2026-12-17',
  },
  {
    id: 'trainee-pipeline',
    name: 'Trainee pipeline',
    sentence: 'How far each trainee has got, from asked to program on, and any request waiting on you.',
    screen: 'more-trial-trainee-pipeline',
    group: 'trainers',
    added: '2026-12-17',
  },
  {
    id: 'who-sees-what',
    name: 'Who sees what',
    sentence: 'Counts of who sees your figures: friends, your saved meals, your trainers and the people you train.',
    screen: 'more-trial-who-sees-what',
    group: 'trainers',
    added: '2026-12-17',
  },
  {
    id: 'zone-anchors',
    name: 'Zone anchors, explained',
    sentence: 'Where the max and resting heart rate behind your zones came from, and readings set aside.',
    screen: 'more-trial-zone-anchors',
    group: 'running',
    added: '2026-12-17',
  },
  {
    id: 'zones-by-day',
    name: 'Zones by kind of day',
    sentence: 'Average minutes in heart-rate zones over 12 weeks on lifting days, run days and other days.',
    screen: 'more-trial-zones-by-day',
    group: 'running',
    added: '2026-12-17',
  },
  {
    id: 'other-cardio',
    name: 'Other cardio by type',
    sentence: 'Walks, rides, swims and every other activity that is not a run, by type, for each of 12 weeks.',
    screen: 'more-trial-other-cardio',
    group: 'running',
    added: '2026-12-17',
  },
  {
    id: 'wear-gaps',
    name: 'Wear and gaps',
    sentence: 'Hours the device was worn on each of the last 13 whole days, and which days were low wear.',
    screen: 'more-trial-wear-gaps',
    group: 'body',
    added: '2026-12-17',
  },
  {
    id: 'steps-sources',
    name: 'Where your steps came from',
    sentence: 'Each day’s steps split into what the device counted and what logged treadmill sessions add.',
    screen: 'more-trial-steps-sources',
    group: 'running',
    added: '2026-12-17',
  },
  {
    id: 'resting-hr-readings',
    name: 'Resting heart rate, three readings',
    sentence: 'Each week’s day resting heart rate, night lowest and night average side by side.',
    screen: 'more-trial-resting-hr-readings',
    group: 'sleep',
    added: '2026-12-17',
  },
  {
    id: 'step-calendar',
    name: 'Step calendar',
    sentence: 'A month grid of daily steps, each day shaded in five bands of your own range and named.',
    screen: 'more-trial-step-calendar',
    group: 'running',
    added: '2026-12-17',
  },
  {
    id: 'night-breaks',
    name: 'When the night breaks',
    sentence: 'Which hours after falling asleep hold your awake periods during the night, over the last 30 nights.',
    screen: 'more-trial-night-breaks',
    group: 'sleep',
    added: '2026-12-17',
  },
  {
    id: 'water-scale',
    name: 'Water and the scale',
    sentence: 'The next morning’s weigh-in change after days with lots of water, beside days with little.',
    screen: 'more-trial-water-scale',
    group: 'food',
    added: '2026-12-17',
  },
  {
    id: 'who-recorded',
    name: 'Who recorded what',
    sentence: 'For sleep and workouts, which source recorded each over the last 30 days, with counts.',
    screen: 'more-trial-who-recorded',
    group: 'body',
    added: '2026-12-17',
  },
  {
    id: 'sleep-strip',
    name: 'Sleep strip',
    sentence: 'Each of the last four weeks’ nights as a thin bar on one clock, so drift and weekend shifts show.',
    screen: 'more-trial-sleep-strip',
    group: 'sleep',
    added: '2026-12-18',
  },
  {
    id: 'feel-against-score',
    name: 'Feel against score',
    sentence: 'The mornings you tapped how recovered you felt, beside the readiness the app stored that day.',
    screen: 'more-trial-feel-score',
    group: 'sleep',
    added: '2026-12-18',
  },
  {
    id: 'body-chapters',
    name: 'Body chapters',
    sentence: 'Name the start of a stretch, like a new block, and see your first and last weigh-in in each.',
    screen: 'more-trial-body-chapters',
    group: 'body',
    added: '2026-12-18',
  },
  {
    id: 'tagged-mornings',
    name: 'Mornings after a tag',
    sentence: 'Resting heart rate, HRV and sleep on mornings you ticked alcohol or travel, beside the others.',
    screen: 'more-trial-tagged-mornings',
    group: 'sleep',
    added: '2026-12-18',
  },
  {
    id: 'trainee-notes',
    name: 'Notes on my trainees',
    sentence: 'Trainers: your own note on each person you train, with a day to come back to it if you like.',
    screen: 'more-trial-trainee-notes',
    group: 'trainers',
    added: '2026-12-17',
  },
  {
    id: 'send-to-several',
    name: 'Send one program to several',
    sentence: 'Trainers: tick the people you train and send one of your programs to each, one at a time.',
    screen: 'more-trial-send-to-several',
    group: 'trainers',
    added: '2026-12-17',
  },
  {
    id: 'what-i-sent',
    name: 'What I sent, and what changed',
    sentence: 'For each person you train, the programs you sent and what you changed in your version since.',
    screen: 'more-trial-what-i-sent',
    group: 'trainers',
    added: '2026-12-17',
  },
  {
    id: 'run-time-climb',
    name: 'Weekly time and climb',
    sentence: 'Time on the run and metres climbed for each of your last 12 weeks, as your runs saved them.',
    screen: 'more-trial-run-time-climb',
    group: 'running',
    added: '2026-12-19',
  },
  {
    id: 'shoe-mileage',
    name: 'Shoe mileage',
    sentence: 'Name a shoe and the day you started it, and see the distance of your runs since then.',
    screen: 'more-trial-shoe-mileage',
    group: 'running',
    added: '2026-12-19',
  },
  {
    id: 'chasing-trophy',
    name: 'Chasing the same trophy',
    sentence: 'On a friend’s profile: the achievements neither of you has unlocked yet, with your own progress.',
    screen: 'more-trial-chasing-trophy',
    group: 'friends',
    added: '2026-12-19',
  },
  {
    id: 'crew-totals',
    name: 'Crew totals',
    sentence: 'Each weighted lift’s best estimated one-rep maxes added up over you and friends who share lifts.',
    screen: 'more-trial-crew-totals',
    group: 'friends',
    added: '2026-12-19',
  },
  {
    id: 'rep-check',
    name: 'Rep check',
    sentence: 'Pick a video of one set and see its reps counted, each set beside your best rep in the clip.',
    screen: 'more-trial-rep-check',
    group: 'lifting',
    added: '2026-12-19',
  },
] as const satisfies readonly TrialDef[];

export type TrialId = (typeof TRIALS)[number]['id'];

/**
 * Old Trials folded into a joined one. What the hub kept about each old one carries over to `into`
 * (`carriedRecord` in data/trial-state.ts), and its old screen opens the joined screen. A group that joins
 * Trials adds one entry here; an old id or screen is never reused.
 */
export type TrialJoin = {
  into: string;
  from: readonly { id: string; name: string; screen: string }[];
};
export const TRIAL_JOINS: readonly TrialJoin[] = [
  {
    into: 'main-lifts',
    from: [
      { id: 'strength-levels', name: 'Strength levels', screen: 'more-trial-strength' },
      { id: 'rep-range-records', name: 'Rep-range records', screen: 'more-trial-rep-records' },
      { id: 'record-age', name: 'Time since each record', screen: 'more-trial-record-age' },
      { id: 'volume-records', name: 'Volume records', screen: 'more-trial-volume-records' },
      { id: 'reps-lost', name: 'Reps lost across sets', screen: 'more-trial-reps-lost' },
      { id: 'big-three-dots', name: 'Big-three total and DOTS', screen: 'more-trial-big-three-dots' },
      { id: 'lift-targets', name: 'Lift targets', screen: 'more-trial-lift-targets' },
    ],
  },
  {
    into: 'plates-and-warm-up',
    from: [
      { id: 'plate-loader', name: 'Plate loader', screen: 'more-trial-plates' },
      { id: 'warm-up-ladder', name: 'Warm-up ladder', screen: 'more-trial-warm-up-ladder' },
    ],
  },
  {
    into: 'session-timing',
    from: [
      { id: 'session-time', name: 'Where the session time goes', screen: 'more-trial-session-time' },
      { id: 'session-length', name: 'How long each session runs', screen: 'more-trial-session-length' },
    ],
  },
  {
    into: 'deload',
    from: [
      { id: 'deload-preview', name: 'Deload preview', screen: 'more-trial-deload-preview' },
      { id: 'deload-lookback', name: 'Deload look-back', screen: 'more-trial-deload-lookback' },
    ],
  },
  {
    into: 'lift-factors',
    from: [
      { id: 'readiness-lifts', name: 'Readiness and lifts', screen: 'more-trial-readiness-lifts' },
      { id: 'best-time', name: 'Training time and strength', screen: 'more-trial-best-time' },
    ],
  },
];

export const TRIAL_IDS: readonly TrialId[] = TRIALS.map((trial) => trial.id);

/**
 * Trials that left the hub for a place the app already had. What was typed about one stays on the phone and the
 * hub still shows it. A group that moves a Trial out adds one entry here.
 */
export const MOVED_TRIALS = [
  { id: 'movement-balance', name: 'Movement balance', group: 'lifting', went: 'Health, on the Training tab’s Movement Balance card', place: 'health-training' },
  { id: 'program-sheet', name: 'Program sheet', group: 'lifting', went: 'Programs, as Share program sheet on each program', place: 'programs' },
] as const;
export type MovedTrial = (typeof MOVED_TRIALS)[number];

/** Old screens of moved Trials that open a screen. Movement balance is a card on a tab, so it has none. */
const MOVED_SCREENS: Record<string, 'programs'> = { 'more-trial-program-sheet': 'programs' };

/** The screen to open for a screen name: a Trial that was joined or moved opens where it went. */
export function joinedScreen<T extends string>(screen: T): T | TrialScreen | 'programs' {
  if (Object.hasOwn(MOVED_SCREENS, screen)) return MOVED_SCREENS[screen];
  const join = TRIAL_JOINS.find((entry) => entry.from.some((old) => old.screen === screen));
  return (join && TRIALS.find((trial) => trial.id === join.into)?.screen) || screen;
}

export function trialById(id: string): (typeof TRIALS)[number] | null {
  return TRIALS.find((trial) => trial.id === id) ?? null;
}

/** The trial whose own screen this is, or null for any other screen (the hub is not a trial). */
export function trialByScreen(screen: string): (typeof TRIALS)[number] | null {
  return TRIALS.find((trial) => trial.screen === joinedScreen(screen)) ?? null;
}

/** The one line under the hub's list. */
export const TRIALS_INTRO =
  'Every Trial is off until you switch it on. Trials never change your scores or anything you’ve logged; a program a trainer sends changes your plan only if you switch it on. Your choices and notes stay on this phone.';
