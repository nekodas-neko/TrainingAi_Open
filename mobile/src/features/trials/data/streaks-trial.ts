import { daysBetweenDateStrs, normalizeDateParamIso, shiftDateStr } from '@trainingai/shared/date-utils';
import { formatCount } from '@trainingai/shared/format/number';
import { plural } from '@trainingai/shared/format/plural';
import { dayStepCount } from '@trainingai/shared/health/activity-steps';
import { computeDayStreak, DEFAULT_MAX_REST_GAP } from '@trainingai/shared/workout/day-streak';
import { targetsSchema } from '../../nutrition/data/models';

/**
 * Streaks beyond lifting (#4612): "hit the protein target", "slept 7 hours or more" and "hit the steps
 * goal". Sleep and steps are counted over the last 30 local days, protein over the last 7 (the days the
 * server's weekly nutrition summary covers: logged food first, `body_metrics` only for a day with no food
 * logged). The counting is `computeDayStreak`, the one the training streak uses: it counts calendar days,
 * a missed day inside the allowance is part of the span and shows as "paused", a longer gap quietly starts
 * over. So "Best: 30 days" can come from fewer hit days. `computeEntryStreak` (the module map points food
 * and sleep there) also takes a rest-gap, but it counts the hit days themselves; this uses the calendar-day
 * rule so all three chips answer to one rule, the training streak's. Whether "Best" should count hit days
 * instead is the owner's call. Nothing here touches the workout streak or an achievement.
 */
export const STREAK_DAYS = 30;
/** Protein reads the weekly nutrition summary, which holds seven days. */
export const PROTEIN_DAYS = 7;
/** Missed days a streak may span before it starts over: the training streak's own allowance. */
export const PAUSE_ALLOWANCE = DEFAULT_MAX_REST_GAP;
/** "Slept 7 hours or more". */
export const SLEEP_HOURS_GOAL = 7;

/** `/api/nutrition/targets`: the stored macro targets. Read by this trial alone through the saved views. */
export const nutritionTargetsSpec = {
  path: '/api/nutrition/targets',
  ttl: 300_000,
  schema: targetsSchema,
};

type DayRow = { date: string; steps?: number | null; protein?: number | null };
type FoodDay = { date: string; proteinG?: number | null; logged?: boolean };
type ActivityLog = { date: string; activityType: string; steps?: number | null };
type Night = {
  date: string;
  durationHours?: number | null;
  provisional?: boolean;
  partialNightAt?: string | null;
  recordingIncomplete?: boolean | null;
};

export type StreakKey = 'protein' | 'sleep' | 'steps';

export type StreakChip = {
  key: StreakKey;
  label: string;
  /** What counts as a hit, in words. */
  rule: string;
  /** The streak in calendar days, as `computeDayStreak` counts it. */
  current: number;
  best: number;
  /** Days with a hit in the window. */
  hitDays: number;
  /** The window this streak was counted over, in days. */
  windowDays: number;
  state: 'today' | 'open' | 'paused' | 'reset' | 'none';
  /** Days missed since the last hit, for a paused streak. */
  missed: number;
  status: string;
};

/** The six reads a streak can need; a streak whose input did not load is listed as missing, not hidden with the rest. */
export type StreakRead = 'rows' | 'sleep' | 'targets' | 'goals' | 'food' | 'activity';
const READ_NAME: Record<StreakRead, string> = {
  rows: 'body readings',
  sleep: 'sleep',
  targets: 'nutrition targets',
  goals: 'goals',
  food: 'food log',
  activity: 'activity',
};
const NEEDS: Record<StreakKey, readonly StreakRead[]> = {
  protein: ['targets', 'food', 'rows'],
  sleep: ['sleep'],
  steps: ['goals', 'rows', 'activity'],
};
/** The line for a streak whose read failed, or null when everything it needs loaded. */
export function unreadReason(key: StreakKey, label: string, failed: readonly StreakRead[]): string | null {
  const first = NEEDS[key].find((read) => failed.includes(read));
  return first ? `${label}: couldn’t read your ${READ_NAME[first]}. Pull down to retry.` : null;
}

export type StreakNoChip = { key: StreakKey; label: string; reason: string };

const inWindow = (date: string, today: string, days = STREAK_DAYS) => date <= today && date >= shiftDateStr(today, -(days - 1));
/** The dash form of a date, or null for one that is not a real day: `/` dates are the server's other spelling. */
const day = (date: string) => normalizeDateParamIso(date);
const positive = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;

function streakFrom(key: StreakKey, label: string, rule: string, hits: readonly string[], today: string, windowDays = STREAK_DAYS): StreakChip {
  const days = [...new Set(hits)].sort();
  const { current, best } = computeDayStreak(days, today, PAUSE_ALLOWANCE);
  const last = days[days.length - 1] ?? null;
  const missed = last && last < today ? daysBetweenDateStrs(last, today) - 1 : 0;
  let state: StreakChip['state'];
  let status: string;
  if (!last) {
    state = 'none';
    status = `Not hit in the last ${windowDays} days.`;
  } else if (current === 0) {
    state = 'reset';
    status = 'Starts again with your next hit.';
  } else if (last === today) {
    state = 'today';
    status = 'Hit today.';
  } else if (missed === 0) {
    state = 'open';
    status = 'Not yet today.';
  } else {
    state = 'paused';
    status = `Paused: ${plural(missed, 'day', 'days')} missed, ${PAUSE_ALLOWANCE} allowed.`;
  }
  return { key, label, rule, current, best, hitDays: days.length, windowDays, state, missed, status };
}

/**
 * The chips this person can have today, and for each of the others the reason it is not there. A target
 * that is not set, or a steps goal set per week, gives no chip and says why; sleep needs no target.
 */
export function streakChips(input: {
  rows: readonly DayRow[];
  /** Reads that failed: the streaks that need them are listed as missing, the others still draw. Their inputs may be empty. */
  failed?: readonly StreakRead[];
  /** `/api/nutrition/weekly-summary`: the last 7 days of counted food logs. */
  foodDays: readonly FoodDay[];
  /** Activity logs, for the treadmill steps the steps goal counts. */
  activities: readonly ActivityLog[];
  nights: readonly Night[];
  proteinTargetG: number | null | undefined;
  stepsGoal: number | null | undefined;
  stepsGoalType: string | null | undefined;
  today: string;
}): { chips: StreakChip[]; missing: StreakNoChip[] } {
  const { today } = input;
  const chips: StreakChip[] = [];
  const missing: StreakNoChip[] = [];
  const rows = input.rows.flatMap((row) => {
    const date = day(row.date);
    return date && inWindow(date, today) ? [{ ...row, date }] : [];
  });

  const failed = input.failed ?? [];
  const protein = input.proteinTargetG;
  const proteinUnread = unreadReason('protein', 'Protein target', failed);
  const sleepUnread = unreadReason('sleep', 'Slept 7 hours or more', failed);
  const stepsUnread = unreadReason('steps', 'Steps goal', failed);
  if (proteinUnread) {
    missing.push({ key: 'protein', label: 'Protein target', reason: proteinUnread });
  } else if (positive(protein)) {
    // Food logged in the app first; the `body_metrics` figure only for a day with no food logged.
    const grams = new Map<string, number | null | undefined>();
    for (const row of rows) if (inWindow(row.date, today, PROTEIN_DAYS)) grams.set(row.date, row.protein);
    for (const food of input.foodDays) {
      const date = day(food.date);
      if (date && food.logged !== false && inWindow(date, today, PROTEIN_DAYS)) grams.set(date, food.proteinG);
    }
    const hits = [...grams].filter(([, g]) => positive(g) && g >= protein).map(([date]) => date);
    chips.push(
      streakFrom('protein', 'Protein target', `A day with ${Math.round(protein)} g of protein or more.`, hits, today, PROTEIN_DAYS),
    );
  } else {
    missing.push({ key: 'protein', label: 'Protein target', reason: 'No protein target is set. Set one in Nutrition and this streak appears.' });
  }

  const nights = input.nights
    .flatMap((night) => {
      const date = day(night.date);
      return date ? [{ ...night, date }] : [];
    })
    .filter(
    (night) => inWindow(night.date, today) && !night.provisional && night.partialNightAt == null && night.recordingIncomplete !== true,
  );
  const slept = nights.filter((night) => positive(night.durationHours) && night.durationHours >= SLEEP_HOURS_GOAL).map((night) => night.date);
  if (sleepUnread) missing.push({ key: 'sleep', label: 'Slept 7 hours or more', reason: sleepUnread });
  else chips.push(streakFrom('sleep', 'Slept 7 hours or more', `A night of ${SLEEP_HOURS_GOAL} hours asleep or more, whole nights only.`, slept, today));

  const goal = input.stepsGoal;
  if (stepsUnread) {
    missing.push({ key: 'steps', label: 'Steps goal', reason: stepsUnread });
  } else if (input.stepsGoalType === 'weekly') {
    missing.push({ key: 'steps', label: 'Steps goal', reason: 'Your steps goal is set per week, so there is no daily steps streak to count.' });
  } else if (positive(goal)) {
    // The way the steps goal counts a day: the device's steps plus treadmill steps (`dayStepCount`).
    const indoor = new Map<string, ActivityLog[]>();
    for (const log of input.activities) {
      const date = day(log.date);
      if (date && inWindow(date, today)) indoor.set(date, [...(indoor.get(date) ?? []), log]);
    }
    const device = new Map(rows.map((row) => [row.date, row.steps]));
    const hits = [...new Set([...device.keys(), ...indoor.keys()])].filter((date) => {
      const steps = dayStepCount(device.get(date), indoor.get(date) ?? []);
      return positive(steps) && steps >= goal;
    });
    chips.push(streakFrom('steps', 'Steps goal', `A day with ${formatCount(Math.round(goal))} steps or more.`, hits, today));
  } else {
    missing.push({ key: 'steps', label: 'Steps goal', reason: 'No steps goal is set. Set one in More, Goals and this streak appears.' });
  }

  const order: StreakKey[] = ['protein', 'sleep', 'steps'];
  chips.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
  return { chips, missing };
}

export const STREAKS_SAYS =
  `Counted in calendar days by the same rule as your training streak: ${PAUSE_ALLOWANCE} missed days in a row are allowed and show as paused, so a streak can span more days than you hit. Sleep and steps look back ${STREAK_DAYS} days, protein ${PROTEIN_DAYS}. It changes no score, plan or streak.`;
