import type { WorkoutResources } from '../../workouts/data/WorkoutResources';
import { yearRowsSpec } from './year-rows';
import type { TrialId } from '../registry';
import { behaviourDaysSpec } from './behaviour-trial';
import { monthReviewView } from './month-trial';
import { coreSpecs, foodLogsSpec } from '../../nutrition/data/models';
import { nutritionTargetsSpec } from './streaks-trial';
import { raceRunsSpec } from './race-trial';
import { bestEffortRunsSpec } from './best-efforts';
import { assignedToMeSpec, relationshipsSpec } from './trainer-models';
import { countedDaysView } from './shared-reads';
import { reactionsSpec, unseenSpec } from './friend-reactions';
import { challengeViews } from './friend-challenges';

type ForgetView = Parameters<WorkoutResources['forgetViews']>[0][number];
/**
 * A saved view to forget. A view picked by a predicate (`queryMatches`) must carry a `matchName`, stable and
 * unique among the predicates on its path: it is what tells two such views apart, since a function cannot be
 * compared (#4932).
 */
export type View = Omit<ForgetView, 'queryMatches'> &
  ({ queryMatches?: undefined; matchName?: undefined } | { queryMatches: (query: Record<string, string>) => boolean; matchName: string });

/**
 * The saved views that belong to a trial alone: what turning it off removes from the phone. A view the
 * rest of the app reads too (the muscle sets Training reads, the feed Community reads) is not listed;
 * it is theirs, and a trial leaves it as it found it. The year of body rows is read only by trials.
 */
const yearRows = (): View[] => {
  const { path, query } = yearRowsSpec('1970-01-01');
  return [{ path, query }];
};
/** The 56 nights of sleep sessions, which several Trials read; one named view so they share it. */
const sleep56View = (): View => ({ path: '/api/sleep-sessions', queryMatches: (query) => query.days === '56', matchName: 'days-56' });
const behaviourDaysView = (): View => ({ path: behaviourDaysSpec.path, query: behaviourDaysSpec.query });
export const TRIAL_VIEWS: Record<TrialId, () => View[]> = {
  'movement-balance': () => [],
  'friends-pr-wall': () => [],
  'tape-measurements': yearRows,
  // The 90 days of check-in answers, supplements and scores is read by these two alone.
  'behaviour-insights': () => [...yearRows(), behaviourDaysView()],
  'self-experiments': () => [...yearRows(), behaviourDaysView()],
  // Strength levels reads only views the rest of the app reads (records, the body overview Profile reads, profile).
  'strength-levels': () => [],
  // The year of body rows, and every saved month read of the year review.
  'your-month': () => [...yearRows(), monthReviewView],
  // Read through views the rest of the app keeps (leaderboard, feed, friends, records, achievements) or holds in
  // memory only (a friend's lifts and profile are never saved), so a trial turned off has nothing to forget.
  'friends-week': () => [],
  'streak-watch': () => [],
  'collection-compare': () => [],
  'lift-compare': () => [],
  // Reads only the records and exercise library the app reads too; the plate sets and the typed weights are not saved.
  'plate-loader': () => [],
  // The sleep nights are read by Your month and Health as well.
  'sleep-regularity': () => [],
  // The trial now reads the nutrition store the phone holds; these are the saved copies an earlier version made, cleared when it is switched off.
  'protein-by-meal': () => [
    { path: foodLogsSpec('1970-01-01').path, queryMatches: () => true, matchName: 'any' },
    { path: coreSpecs.mealTypes.path },
  ],
  // The year of body rows is shared; the stored macro targets are read by this trial alone, and the nights and goals are the app's own.
  streaks: () => [...yearRows(), { path: nutritionTargetsSpec.path }],
  // Ninety days of activity logs, under a key of its own: the app's 30-day copy is Health's and stays.
  'race-times': () => [{ path: raceRunsSpec.path, query: raceRunsSpec.query }],
  // The counted days (the one 56-day read, one saved copy per local day) and the year of body rows are shared with the trials that read them.
  'weekly-reality-check': () => [...yearRows(), countedDaysView()],
  // Both views belong to this trial alone; the programs list it also reads is the app's own.
  'training-others': () => [relationshipsSpec, assignedToMeSpec].map(({ path }) => ({ path })),
  // The reactions list and the new-reaction count (one saved copy per cursor) belong to this trial alone. The
  // phone's place in the list is a time the server gave, not a read, and stays.
  'friends-reactions': () => [{ path: reactionsSpec.path }, { path: unseenSpec(null).path, queryMatches: () => true, matchName: 'any' }],
  // The challenge list and every saved scoreboard share one path (the scoreboard is `?id=`), so one view takes them all.
  'friends-challenges': challengeViews,
  // Reads the records list and each lift's history, both views the exercise sheet reads too, so there is nothing of its own to forget.
  'rep-range-records': () => [],
  'record-age': () => [],
  // Same two reads as Rep-range records (the records list, each lift's history), both views the exercise sheet reads too.
  'reps-lost': () => [],
  // The year of body rows (weigh-ins) is shared; the records, each lift's history and the profile are the app's own.
  'big-three-dots': yearRows,
  // The 30-day food totals are held in memory only (the spec saves nothing), so a trial turned off has no saved copy to forget.
  'food-sources': () => [],
  // The 30-day nutrient sums are held in memory only (the spec saves nothing), so a trial turned off has no saved copy to forget.
  'nutrient-days': () => [],
  // Reads the same memory-only view as Other nutrients by day, so there is nothing saved to forget.
  'meal-slots': () => [],
  // The sleep nights are the app's own. The typed need and the pauses are the person's and stay when the Trial is off, under the trial's own key; only “Delete my sleep need” on the screen removes them (#4824).
  'sleep-debt': () => [],
  // The 56-day counted days and the 56-night read are this trial's alone (their own queries); the year of body rows is shared.
  'weekday-weekend': () => [
    ...yearRows(),
    countedDaysView(),
    sleep56View(),
  ],
  // The supplements list is the app's own; each supplement's 30 days of doses are held in memory only.
  'supplement-adherence': () => [],
  // The sessions and lifts are held in memory only; the year of body rows (resting heart rate, HRV) is shared.
  'deload-lookback': yearRows,
  // The lifting sessions, the nights and their food times are each held in memory only (their specs save nothing), so a
  // trial turned off has no saved copy to forget; its own switch and note are the hub's.
  'readiness-lifts': () => [],
  'best-time': () => [],
  'last-meal': () => [],
  // The lifting sessions are held in memory only; the 56-night read is the one Weekday versus weekend and the other night Trials read, so it goes with the last of them.
  // The records list is the app's own; the lifting sessions and the 91 days of HRV nights are held in memory only. The 56 counted days and the 56 nights are shared with Weekday versus weekend and the other trials that read them, so each goes with the last of them.
  // The sessions with their food totals are held in memory only; the 56 counted days are shared with Weekday versus weekend and the other trials that read them, so they go with the last of them.
  'meals-around-training': () => [countedDaysView()],
  'before-records': () => [countedDaysView(), sleep56View()],
  'late-sessions': () => [sleep56View()],
  // The 90 days of runs are the saved view Race times reads under the same key: it goes with the last of the two.
  // The year of body rows is shared with the Tape trial and the other trials that read it.
  'recomp-lens': yearRows,
  // The friend's session dates are held in memory only (the trial's feed read saves nothing); the friends list and your own trained days are the app's.
  'together-days': () => [],
  // The 56-day counted days, nights and year of body rows are shared with Weekday versus weekend; the 90 days of runs with Race times.
  // The lifting sessions are held in memory only. The view goes with the last trial that reads it.
  // Reads the records list and each lift's history, both views the exercise sheet reads too, so there is nothing of its own to forget.
  'volume-records': () => [],
  // Counts from the reads Weekday versus weekend, the Behaviour trials and Training days read: the 56 counted days and nights, the
  // year of body rows and the 90 days of check-ins (all shared, so each goes with the last trial that reads it). The lifting
  // sessions are held in memory only.
  'data-coverage': () => [
    ...yearRows(),
    behaviourDaysView(),
    countedDaysView(),
    sleep56View(),
  ],
  'training-days': () => [
    ...yearRows(),
    countedDaysView(),
    sleep56View(),
    { path: raceRunsSpec.path, query: raceRunsSpec.query },
  ],
  // The 56 counted days are shared with Weekday versus weekend and the other trials that read them; the stored meal times and the
  // lifting days are held in memory only, so the counted days go with the last trial that reads them.
  'eating-window': () => [countedDaysView()],
  // The rolled-up sessions are held in memory only, so a trial turned off has no saved copy to forget.
  'session-time': () => [],
  // The 90 days of runs are the saved view Race times and the other run trials read under the same key: it goes with the last of them.
  'run-pacing': () => [{ path: raceRunsSpec.path, query: raceRunsSpec.query }],
  // The 90 days of runs are the saved view Race times and the other run trials read under the same key: it goes with the last of them.
  'route-repeats': () => [{ path: raceRunsSpec.path, query: raceRunsSpec.query }],
  // The year of body rows is shared; the lifting sessions are held in memory only.
  'weigh-in-rhythm': yearRows,
  // The 90 days of runs are the saved view Race times and the other run trials read under the same key: it goes with the last of them.
  'run-mileage': () => [{ path: raceRunsSpec.path, query: raceRunsSpec.query }],
  // The same 90 days of runs; the saved view goes with the last of the run Trials.
  'run-time-climb': () => [{ path: raceRunsSpec.path, query: raceRunsSpec.query }],
  // The same 90 days of runs. The shoe names and start dates are the person's and stay when it is off (#4824).
  'shoe-mileage': () => [{ path: raceRunsSpec.path, query: raceRunsSpec.query }],
  // Your own achievements are the app's view and the friend's profile is held in memory only, so there is nothing of its own to forget.
  'chasing-trophy': () => [],
  // Your records, the exercise library and the friends list are the app's own views; each friend's lifts are held in memory only and dropped on leaving.
  'crew-totals': () => [],
  // Reads the records list and the friends list, both the app's own; a friend's lifts are held in memory only. The targets the person typed are theirs and stay.
  'lift-targets': () => [],
  // Reads the records and exercise library the app reads too; the typed ladder is the person's and stays.
  'warm-up-ladder': () => [],
  // The reaction list is the saved view Friends' reactions reads under the same key: it goes with the last of the two. The feed and friends list are the app's own.
  'cheer-queue': () => [{ path: reactionsSpec.path }],
  // Reads the friends leaderboard, the app's own view; the totals it last saw are kept on the phone and stay when it is off (#4788).
  'friends-milestones': () => [],
  // The received list is Training others' saved view under the same key: it goes with the last of the two. The programs list is the app's own.
  'program-follow': () => [{ path: assignedToMeSpec.path }],
  // The lifting sessions are held in memory only; the 56 counted days and the 90 days of runs are shared with the Trials that read them, so each goes with the last of them. The typed targets are the person's and stay.
  'weekly-targets': () => [countedDaysView(), { path: raceRunsSpec.path, query: raceRunsSpec.query }],
  // The lifting sessions are held in memory only; the 56 nights are shared with the night Trials, so they go with the last of them. The notes and tags are the person's and stay.
  'day-notes': () => [sleep56View()],
  // The lifting sessions are held in memory only, so there is no saved copy to forget.
  'session-length': () => [],
  // The lifting sessions are held in memory only; the nights are the app's own and the food days are the phone's nutrition store. The typed list and ticks are the person's and stay.
  checklist: () => [],
  // The 90 days of runs are the saved view Race times and the other run trials read under the same key: it goes with the last of them. The last distance is the person's and stays.
  'pace-planner': () => [{ path: raceRunsSpec.path, query: raceRunsSpec.query }],
  // The nights are the app's own; the typed wake time is the person's and stays.
  'bedtime-plan': () => [],
  // The programs and phase sets are the app's own; the lifting sessions are held in memory only. Nothing is typed or saved.
  'deload-preview': () => [],
  // The usual portions are held in memory only; the nutrition store and the energy read are the app's own. Nothing is typed or saved.
  'food-gap': () => [],
  'best-efforts': () => [{ path: bestEffortRunsSpec.path, query: bestEffortRunsSpec.query }],
  // Reads the friends leaderboard, the app's own view; each finished week's read is held in memory only. Nothing is typed or kept.
  'challenge-sizer': () => [],
  // The relationships list is Training others' saved view under the same key: it goes with the last of the two. Each trainee's sent programs are held in memory only.
  'programs-sent': () => [relationshipsSpec].map(({ path }) => ({ path })),
  // The foods are held in memory only (the spec saves nothing), so a trial turned off has no saved copy to forget.
  'pre-session-foods': () => [],
  // Both read the programs list (the app's own view) and, for the second, the received list, which Training others and Program follow-through also keep: it goes with the last of them.
  'program-sheet': () => [],
  // The received list is Training others', What's new's and Program follow-through's saved view under the same key, so it goes with the last of them. Your sessions are held in memory only and the programs list is the app's own.
  'program-week-fit': () => [assignedToMeSpec].map(({ path }) => ({ path })),
  // Each friend's meals are held in memory only (the friend meal screen's own reader) and the friends list is the app's own: there is no saved copy to forget.
  'friends-meals-protein': () => [],
  'whats-new': () => [assignedToMeSpec].map(({ path }) => ({ path })),
  // The reactions list, the new-reaction counts (one saved copy per cursor) and the challenge list: both go with the last Trial that reads them. The feed is Community's own; the cursor and the seen feed events are kept on the phone, as a typed value is.
  'since-you-looked': () => [{ path: reactionsSpec.path }, { path: unseenSpec(null).path, queryMatches: () => true, matchName: 'any' }, ...challengeViews()],
  // The challenge list and every saved scoreboard share one path, so one view takes them all; it goes with the last Trial that reads it.
  'team-week-catch-up': challengeViews,
  // The same challenge views as the catch-up line; they go with the last Trial that reads them.
  'team-week-result': challengeViews,
  // The next session, each friend's lifts and the library list are held in memory only or are the app's own; the friends list is the app's own. Nothing of a friend's is saved, so there is no saved copy to forget.
  'friends-tonight-lifts': () => [],
  // The program list is the app's own; the received list is Training others' and Program follow-through's saved view under the same key, so it goes with the last of them. Nothing is typed or kept.
  'before-you-send': () => [{ path: assignedToMeSpec.path }],
  // The relationships list is Training others' saved view under the same key: it goes with the last of the Trials that read it. Each trainee's sent programs are held in memory only.
  'trainee-pipeline': () => [relationshipsSpec].map(({ path }) => ({ path })),
  // The relationships list is Training others' saved view under the same key: it goes with the last of the Trials that read it. The notes themselves are typed text and stay, like the other typed values.
  'trainee-notes': () => [relationshipsSpec].map(({ path }) => ({ path })),
  // The relationships list and the received list are Training others' saved views under the same keys; each goes with the last of the Trials that read it. The programs read for the list to pick from is the app's own, and nothing is saved by the send itself.
  'send-to-several': () => [relationshipsSpec, assignedToMeSpec].map(({ path }) => ({ path })),
  // The relationships list and the received list are Training others' saved views under the same keys. Each trainee's sent summaries are held in memory only; what was sent is typed-like text kept under its own key and stays.
  'what-i-sent': () => [relationshipsSpec, assignedToMeSpec].map(({ path }) => ({ path })),
  // The relationships list is Training others' saved view under the same key: it goes with the last of the Trials that read it. The friends list is the app's own, and the meal-sharing setting is never saved on the phone (its spec keeps no copy).
  'who-sees-what': () => [relationshipsSpec].map(({ path }) => ({ path })),
  // Reads the heart-rate profile, the app's own view (the zone cards and workouts read it too), so there is no saved copy of its own to forget.
  'zone-anchors': () => [],
  // The zone minutes are held in memory only (the window moves every day); the lifting sessions likewise. The 90 days of runs are the saved view Race times and the other run trials read under the same key: it goes with the last of them.
  'zones-by-day': () => [{ path: raceRunsSpec.path, query: raceRunsSpec.query }],
  // The 90 days of activities are the saved view Race times and the other run Trials read under the same key: it goes with the last of them.
  'other-cardio': () => [{ path: raceRunsSpec.path, query: raceRunsSpec.query }],
  // The health trends are the app's own view (Home and the Health cards read them); there is nothing of this trial's own to forget.
  'wear-gaps': () => [],
  // The year of body rows is shared with the body Trials; the 30 days of activity logs are Health's own view, which stays.
  'steps-sources': yearRows,
  // The year of body rows and the 56 nights are shared with the Trials that read them, so each goes with the last of them.
  'resting-hr-readings': () => [...yearRows(), sleep56View()],
  // The year of body rows is shared with the body Trials; the 30 days of activity logs are Health's own view, which stays.
  'step-calendar': yearRows,
  // The sleep nights are the app's own view (Health and the other sleep Trials read them); there is nothing of this trial's own to forget.
  'night-breaks': () => [],
  // The year of body rows is shared with the body Trials; it goes with the last of them.
  'water-scale': yearRows,
  // The nights and the 30 days of activity logs are the app's own views (Health and the sleep Trials read them); nothing of this trial's own to forget.
  'who-recorded': () => [],
  // The 56 nights are shared with Weekday versus weekend and the other night Trials, so they go with the last of them.
  // The 90 days of check-in answers and scores are shared with the Behaviour trials, so they go with the last of them.
  'feel-against-score': () => [behaviourDaysView()],
  // The year of body rows is shared with the body Trials; the chapter names and dates are the person's and stay.
  'body-chapters': yearRows,
  // The 90 days of check-in answers, the year of body rows and the 56 nights are shared with the Trials that read them, so each goes with the last of them.
  'tagged-mornings': () => [...yearRows(), behaviourDaysView(), sleep56View()],
  // Reads a video the person picks and never keeps it: the track is held in memory for the visit and dropped with
  // it. Only the numbers the person chooses to keep are stored, for 14 days.
  'rep-check': () => [],
  'sleep-strip': () => [sleep56View()],
};

export const viewKey = (view: View) => JSON.stringify([view.path, view.query ?? null, view.queryMatches ? view.matchName : null]);

/**
 * Removes the trial's saved copies from the phone, whatever day each was taken on, except a view another
 * trial that is still on reads too (the year of body rows is shared by three): it goes with the last of them.
 */
export async function forgetTrialViews(
  resources: Pick<WorkoutResources, 'forgetViews'> | null,
  id: TrialId,
  stillOn: readonly TrialId[] = [],
) {
  const kept = new Set(stillOn.filter((other) => other !== id).flatMap((other) => TRIAL_VIEWS[other]().map(viewKey)));
  const views = TRIAL_VIEWS[id]().filter((view) => !kept.has(viewKey(view)));
  if (views.length > 0) await resources?.forgetViews(views);
}
