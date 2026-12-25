import { bandColor, type statusColors } from '../../shared/theme/tokens';
import { GENERIC_INSUFFICIENT_INSIGHT } from '@trainingai/shared/health/correlation';
import { formatCount } from '@trainingai/shared/format/number';
import { formatDateDisplay } from '@trainingai/shared/date-utils';
import { gainTone, type GainTone } from '@trainingai/shared/health/strength-progress';
import {
  TREND_COLOR,
  strengthDeltaText,
  strengthGroups,
  type BarMetric,
} from '@trainingai/shared/health/strength-progress';

// Colours and wording for Health > Progress, matching the current app's Strength Progress and
// Goals cards (components/health/strength-progress-card.tsx, goals-progress-card.tsx).

/** Width of one strength bar. Narrowed from 112 when the number beside it gained "Best" (#4394), so the lift's name keeps its width. */
export const STRENGTH_BAR_WIDTH = 96;

/** Width of the box each 60 / 70 / 80 label is centred in. Wide enough that scaled digits never wrap; the digits themselves are narrower than the space between guides. */
export const STRENGTH_MARKER_LABEL_WIDTH = 20;

/** Where the dashed 60 / 70 / 80 guides sit on a strength bar. */
export const STRENGTH_BAR_MARKERS = [60, 70, 80] as const;

/** The guides that carry a number. 60 / 70 / 80 sit about 10 px apart, closer than a label is wide, so only the outer two are named; 70 still has its dashed guide. */
export const STRENGTH_BAR_LABELLED_MARKERS = [60, 80] as const;
/**
 * The one line that explains the strength bars and their 60 and 80 marks, by view (#4143, #4436).
 * "Sets" fills the bar with the last working set over the best 1RM; "1RM" with the latest 1RM over
 * the best, so neither caption says "today".
 */
export function strengthBarCaption(mode: 'working' | 'latest') {
  const marks = `Marks at ${STRENGTH_BAR_LABELLED_MARKERS.join('% and ')}%.`;
  return mode === 'working'
    ? `Bar: your last working set as a share of your best 1RM. ${marks}`
    : `Bar: your latest 1RM as a share of your best. ${marks}`;
}

// The two hexes strength-progress.ts hands back for a "near best" bar and for a steady one. They are
// the dark values; the light theme draws them from its own tokens so they keep 3:1 on the card (#4436).
const SHARED_GOLD = '#fbbf24';
const SHARED_PURPLE = '#bf5fff';

/**
 * The colour a strength bar is drawn in: the shared band colour mapped to the theme in use. Gold (a
 * lift at 99.5% or more) takes the theme's gold, purple (no change) its Progress accent, and green,
 * amber and red their status colours. Dark gives the same values as before.
 */
export function strengthBarColor(
  color: string,
  theme: { progress: { strength: string; strengthBest: string }; status: typeof statusColors.dark },
): string {
  if (color === SHARED_GOLD) return theme.progress.strengthBest;
  if (color === SHARED_PURPLE) return theme.progress.strength;
  return bandColor(color, theme.status);
}

/** The one key under the strength rows, in the order a lift is read: moved up, level, down, or at its best. */
export function strengthBarKey(theme: Parameters<typeof strengthBarColor>[1]) {
  return [
    { label: 'Up', color: strengthBarColor(TREND_COLOR.up, theme) },
    { label: 'Level', color: theme.progress.strength },
    { label: 'Down', color: strengthBarColor(TREND_COLOR.down, theme) },
    { label: 'At your best', color: theme.progress.strengthBest },
  ];
}

/** What a bar's colour says, for a screen reader: gold wins over the trend, as `strengthGroups` colours it. */
export function strengthBarState(metric: Pick<BarMetric, 'color' | 'trend'>) {
  if (metric.color === SHARED_GOLD) return 'At your best';
  return metric.trend === 'up' ? 'Up' : metric.trend === 'down' ? 'Down' : 'Level';
}

/** Fills below this still show a sliver, so a low lift never reads as an empty bar. */
export const STRENGTH_BAR_MIN_PCT = 4;

export function strengthFillPct(pct: number): number {
  return Math.max(pct, STRENGTH_BAR_MIN_PCT);
}

// The session grouping is shared with the web card: re-exported here for the Progress panel.
export { strengthGroups };

/** The delta text beside a bar (shared with the current app) in the theme's better / worse colour. */
export function strengthDelta(
  metric: BarMetric,
  colors: { trendUp: string; trendDown: string },
): { text: string; color: string } | null {
  const text = strengthDeltaText(metric);
  if (text === null) return null;
  return { text, color: metric.trend === 'up' ? colors.trendUp : colors.trendDown };
}

/** The session of the most recently trained exercise that has a reading, as the current app marks it. */
export function lastTrainedSession(
  exercises: readonly { sessionName: string; date?: string | null; estimated1rm: number | null }[],
): string | null {
  let name: string | null = null;
  let latest: string | null = null;
  for (const exercise of exercises) {
    if (exercise.estimated1rm == null || !exercise.date) continue;
    if (!latest || exercise.date > latest) {
      latest = exercise.date;
      name = exercise.sessionName;
    }
  }
  return name;
}

export type GoalKey = 'Steps' | 'Calories' | 'Water' | 'Sleep' | 'Workouts';

/** The goals a person sets themselves, under More → My goals. Calories and Workouts come from the plan. */
const SETTABLE_GOALS: readonly GoalKey[] = ['Steps', 'Water', 'Sleep'];

/**
 * What a goal row is called. "Calories" here is food eaten (the intake the body-metadata route
 * returns), while the Body tab uses the word for energy burned, so the row says which (#4436).
 */
export function goalRowLabel(key: GoalKey): string {
  return key === 'Calories' ? 'Calories eaten' : key;
}

/**
 * The muted line under the goals when one the person can set is missing, naming it and where it is
 * set; null when there is nothing for them to do (a week with no scheduled workouts is not theirs
 * to set here).
 */
export function goalsHint(missing: readonly GoalKey[]): string | null {
  const names = SETTABLE_GOALS.filter((key) => missing.includes(key)).map((key) => key.toLowerCase());
  if (!names.length) return null;
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  return `Your ${list} ${names.length === 1 ? 'goal shows' : 'goals show'} here once set. Set ${names.length === 1 ? 'it' : 'them'} in More → My goals.`;
}

/** The unit each goal's figures are counted in, one table beside the row model. */
export const GOAL_UNITS: Record<GoalKey, string> = {
  Steps: 'steps',
  Calories: 'kcal',
  Water: 'ml',
  Sleep: 'h',
  Workouts: 'sessions',
};

/**
 * "3,200 / 8,000 steps", with a tick once the goal is met. A goal with nothing recorded reads
 * "Not recorded" against its target: never 0, and never a tick.
 */
export function goalCountText(key: GoalKey, value: number | null, goal: number): string {
  const unit = key === 'Workouts' && goal === 1 ? 'session' : GOAL_UNITS[key];
  const target = `${formatCount(goal, { decimals: 1 })} ${unit}`;
  if (value == null) return `Not recorded · goal ${target}`;
  // The raw values, as the current app's GoalProgressBar does: 7.96 of 8 prints "8 / 8" without a tick.
  const done = goal > 0 && value >= goal;
  return `${formatCount(value, { decimals: 1 })} / ${target}${done ? ' ✓' : ''}`;
}

/** The colour of a strength-trend gain: up green, down red, flat amber, from the status tokens. */
export function gainColor(
  gainPct: number | null | undefined,
  status: { success: string; danger: string; warning: string },
): string | null {
  const tone: GainTone | null = gainTone(gainPct);
  if (tone === null) return null;
  return { up: status.success, down: status.danger, flat: status.warning }[tone];
}

export const TREND_EMPTY_FALLBACK = 'Keep logging to unlock this trend';

/**
 * The line under "Not enough data yet": the server's own sentence when it sent one. The server's
 * generic "Not enough paired data yet." only repeats the heading, so it draws no line (#4436).
 */
export function trendEmptyLine(insight: string | null | undefined): string | null {
  const sentence = insight?.trim();
  if (sentence === GENERIC_INSUFFICIENT_INSIGHT) return null;
  return sentence ? sentence : TREND_EMPTY_FALLBACK;
}

/** True when the server withheld a correlation: its sentence is shown and its chart is not drawn. */
export function isWithheld(data: { withheld?: string | null } | null | undefined) {
  return !!data?.withheld;
}

/** What a screen reader says for one effort bar: the day the way the visible label writes it, not the raw date. */
export function effortBarDescription(point: { date: string; sessionRpe: number; sessionLoad: number }): string {
  return `${formatDateDisplay(point.date, 'short')}: RPE ${point.sessionRpe}/10, effort load ${point.sessionLoad}`;
}
