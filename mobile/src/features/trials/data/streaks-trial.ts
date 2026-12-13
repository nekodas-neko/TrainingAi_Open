import { daysBetweenDateStrs, shiftDateStr } from '@trainingai/shared/date-utils';
import { formatCount } from '@trainingai/shared/format/number';
import { plural } from '@trainingai/shared/format/plural';
import { computeDayStreak, DEFAULT_MAX_REST_GAP } from '@trainingai/shared/workout/day-streak';
import { targetsSchema } from '../../nutrition/data/models';

/**
 * Streaks beyond lifting (#4612): "hit the protein target", "slept 7 hours or more" and "hit the steps
 * goal", each counted over the last 30 local days from rows the phone already reads. The counting is
 * `computeDayStreak`, the one the training streak uses, with its rest allowance as the pause allowance:
 * a missed day inside it is "paused", a longer gap quietly starts over. Nothing here touches the
 * workout streak or an achievement.
 */
export const STREAK_DAYS = 30;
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
  state: 'today' | 'open' | 'paused' | 'reset' | 'none';
  /** Days missed since the last hit, for a paused streak. */
  missed: number;
  status: string;
};

export type StreakNoChip = { key: StreakKey; label: string; reason: string };

const inWindow = (date: string, today: string) => date <= today && date >= shiftDateStr(today, -(STREAK_DAYS - 1));
const positive = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;

function streakFrom(key: StreakKey, label: string, rule: string, hits: readonly string[], today: string): StreakChip {
  const days = [...new Set(hits)].sort();
  const { current, best } = computeDayStreak(days, today, PAUSE_ALLOWANCE);
  const last = days[days.length - 1] ?? null;
  const missed = last && last < today ? daysBetweenDateStrs(last, today) - 1 : 0;
  let state: StreakChip['state'];
  let status: string;
  if (!last) {
    state = 'none';
    status = `Not hit in the last ${STREAK_DAYS} days.`;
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
  return { key, label, rule, current, best, hitDays: days.length, state, missed, status };
}

/**
 * The chips this person can have today, and for each of the others the reason it is not there. A target
 * that is not set, or a steps goal set per week, gives no chip and says why; sleep needs no target.
 */
export function streakChips(input: {
  rows: readonly DayRow[];
  nights: readonly Night[];
  proteinTargetG: number | null | undefined;
  stepsGoal: number | null | undefined;
  stepsGoalType: string | null | undefined;
  today: string;
}): { chips: StreakChip[]; missing: StreakNoChip[] } {
  const { today } = input;
  const chips: StreakChip[] = [];
  const missing: StreakNoChip[] = [];
  const rows = input.rows.filter((row) => inWindow(row.date, today));

  const protein = input.proteinTargetG;
  if (positive(protein)) {
    const hits = rows.filter((row) => positive(row.protein) && row.protein >= protein).map((row) => row.date);
    chips.push(streakFrom('protein', 'Protein target', `A day with ${Math.round(protein)} g of protein or more.`, hits, today));
  } else {
    missing.push({ key: 'protein', label: 'Protein target', reason: 'No protein target is set. Set one in Nutrition and this streak appears.' });
  }

  const nights = input.nights.filter(
    (night) => inWindow(night.date, today) && !night.provisional && night.partialNightAt == null && night.recordingIncomplete !== true,
  );
  const slept = nights.filter((night) => positive(night.durationHours) && night.durationHours >= SLEEP_HOURS_GOAL).map((night) => night.date);
  chips.push(streakFrom('sleep', 'Slept 7 hours or more', `A night of ${SLEEP_HOURS_GOAL} hours asleep or more, whole nights only.`, slept, today));

  const goal = input.stepsGoal;
  if (input.stepsGoalType === 'weekly') {
    missing.push({ key: 'steps', label: 'Steps goal', reason: 'Your steps goal is set per week, so there is no daily steps streak to count.' });
  } else if (positive(goal)) {
    const hits = rows.filter((row) => positive(row.steps) && row.steps >= goal).map((row) => row.date);
    chips.push(streakFrom('steps', 'Steps goal', `A day with ${formatCount(Math.round(goal))} steps or more.`, hits, today));
  } else {
    missing.push({ key: 'steps', label: 'Steps goal', reason: 'No steps goal is set. Set one in More, Goals and this streak appears.' });
  }

  const order: StreakKey[] = ['protein', 'sleep', 'steps'];
  chips.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
  return { chips, missing };
}

export const STREAKS_SAYS =
  `Counted over the last ${STREAK_DAYS} days, by the same rule as your training streak: ${PAUSE_ALLOWANCE} missed days in a row are allowed and show as paused. It changes no score, plan or streak.`;
