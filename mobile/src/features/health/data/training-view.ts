import { formatDateDisplay, toAestDateStr } from '@trainingai/shared/date-utils';
import { activityRowText } from '@trainingai/shared/format/activity-row';
import { formatActivityTitle } from '@trainingai/shared/format/activity-title';
import { plural } from '@trainingai/shared/format/plural';
import { phaseLongLabel, lastTrainedLabel } from '@trainingai/shared/ai-periodization/status-labels';
import { PATTERN_LABEL, movementBalance } from '@trainingai/shared/health/movement-balance';
import {
  GENERIC_LEGEND,
  GENERIC_TARGET,
  MAX_TARGET,
  VOLUME_TARGET_LEGEND,
  VOLUME_UNTRAINED_LABEL,
  type VolumeTone,
} from '@trainingai/shared/health/volume-band';
import { weekOverWeekChange } from '@trainingai/shared/health/trend-delta';
import { seriesShape, trimLeadingGaps } from '@trainingai/shared/health/series-gaps';

// What the Health Training cards print, kept out of the components so each rule is tested once.
// The wording follows the current app's cards (components/health/*).

type ActivityRowInput = {
  id: string;
  date: string;
  title: string | null;
  activityType: string;
  startTime: string | null;
  durationMin: number | null;
  distanceKm: number | null;
  caloriesBurned: number | null;
};

// "Activities this week": the log's own week, Monday on, whatever date separator it came with.
export function weekActivities<T extends { date: string }>(logs: readonly T[], weekStart: string) {
  return logs.filter((log) => log.date.replace(/\//g, '-') >= weekStart);
}

/** The count beside "Activities This Week": "1 activity", never "session", which is the gym's word. */
export function activityCountLabel(count: number) {
  return plural(count, 'activity', 'activities');
}

// The figures come from the shared formatter the current app's history card uses.
export function activityRow(log: ActivityRowInput) {
  return {
    title: formatActivityTitle(log.title ?? log.activityType),
    ...activityRowText(log),
  };
}

// "3 / 13 sets" against a program target (the target is a count, so always plural), "3 sets"
// without one.
export function muscleSetsLabel(sets: number, target: number | null) {
  return target !== null
    ? `${sets} / ${target} sets`
    : plural(sets, 'set', 'sets');
}

/** What the Muscle Volume card says at the right of its title, as weekly-muscle-sets-card.tsx does. */
export function muscleVolumeCaption(muscles: readonly { target: number | null }[]) {
  return muscles.some((row) => row.target !== null)
    ? 'vs your program target'
    : `Target: ${GENERIC_TARGET}–${MAX_TARGET} sets`;
}

/**
 * The line under the Muscle Volume title when the week's targets follow a training phase other than
 * accumulation (a deload week's target is lower; the route says so in `phase.dominant`). Null
 * otherwise. A sentence only: no number changes (#4436).
 */
export function muscleVolumePhaseLine(
  phase: { scale?: number | null; dominant?: string | null } | null | undefined,
) {
  // Only when the targets really were scaled: a baseline week is named by the route but scales
  // nothing, and a week of mixed phases is scaled without its most common phase being the cause.
  const scale = phase?.scale;
  if (typeof scale !== 'number' || scale >= 0.995) return null;
  const dominant = phase?.dominant;
  return dominant && LOWER_VOLUME_PHASES.has(dominant)
    ? `Targets are lower this week for your ${phaseLongLabel(dominant)} sessions.`
    : 'Targets are lower this week: some sessions are in a lighter phase.';
}
/** The phases whose sessions carry fewer sets than the plan's usual week. */
const LOWER_VOLUME_PHASES = new Set(['intensification', 'realisation', 'deload']);

/**
 * The key above the body map, one square per band in the same colours the bars and the map use
 * (`palette` is that one tone-to-colour mapping), then "Not trained" as an outlined square in the
 * untrained grey. Each square carries its words, so colour is never the only cue.
 */
export function muscleLegendItems(
  hasTargets: boolean,
  palette: Record<VolumeTone, string>,
  untrained: string,
): { label: string; color: string; shape: 'square'; outlined?: boolean }[] {
  const bands = hasTargets ? VOLUME_TARGET_LEGEND : GENERIC_LEGEND;
  return [
    ...bands.map((band) => ({
      label: band.label,
      color: palette[band.tone],
      shape: 'square' as const,
    })),
    { label: VOLUME_UNTRAINED_LABEL, color: untrained, shape: 'square', outlined: true },
  ];
}

export function periodizationRow(session: {
  state?: {
    phase?: string;
    currentPhase?: string;
    sessionsInPhase?: number | null;
    baselineComplete?: boolean | null;
  } | null;
  lastTrainedDaysAgo: number | null;
}) {
  const state = session.state;
  const phase = state?.phase ?? state?.currentPhase ?? 'baseline';
  const label = !state
    ? session.lastTrainedDaysAgo === null
      ? 'Not started yet'
      : 'Baseline builds from next session'
    : phase === 'baseline' && !state.baselineComplete
      ? 'Baseline needed'
      : `${phaseLongLabel(phase)} · ${plural(state.sessionsInPhase ?? 0, 'session', 'sessions')}`;
  return {
    phase,
    label,
    // The web card offers "Use prior data" on exactly this state.
    needsBaseline: !!state && phase === 'baseline' && !state.baselineComplete,
    // The workouts know when the session was last trained whether or not a plan state exists.
    recency: lastTrainedLabel(session.lastTrainedDaysAgo),
  };
}

/** Under the AI Periodization title: what the rows are and what a baseline is, in plain words. */
export const PERIODIZATION_CAPTION =
  'Where each session is in your plan. A baseline is your starting strength, worked out from your logged sets and any starting estimates you typed.';

/** Whether the caption has anything to explain: it sits above session rows, not above an empty list. */
export function showPeriodizationCaption(sessionCount: number | undefined) {
  return sessionCount === undefined || sessionCount > 0;
}

/** The one-line question before "Use prior data" posts; the request it guards is unchanged. */
export function applyPriorDataPrompt(sessionName: string) {
  return `Finish the baseline for ${sessionName} from your earlier logs?`;
}

/** The confirm button names the session, so it reads right even when the card sits below all rows. */
export function applyPriorDataConfirmLabel(sessionName: string) {
  return `Use prior data for ${sessionName}`;
}

export const APPLY_PRIOR_DATA_PATH = '/api/ai-periodization/baseline/complete';
export const APPLY_PRIOR_DATA_LABEL = 'Use prior data →';
/** Body of `POST /api/ai-periodization/baseline/complete` (strict: the session id and nothing else). */
export function applyPriorDataBody(sessionId: string) {
  return { sessionId };
}

// Push / pull / legs / other: the bar is scaled to the biggest row so the shortest stays legible,
// and the counts are whole numbers.
export function movementRows(muscles: { muscle: string; sets: number }[]) {
  const { rows, total } = movementBalance(muscles);
  const max = Math.max(0, ...rows.map((row) => row.sets));
  return {
    total,
    rows: rows.map((row) => ({
      key: row.pattern,
      label: PATTERN_LABEL[row.pattern],
      percent: `${Math.round(row.pct)}%`,
      sets: plural(Math.round(row.sets), 'set', 'sets'),
      fraction: max > 0 ? row.sets / max : 0,
    })),
  };
}

// What each training trend measures, in plain words: the caption under its title, and the unit a
// screen reader says after each reading. Density is kg lifted per active minute
// (packages/shared/src/health/workout-density.ts).
export const TREND_UNITS = {
  duration: { caption: 'Minutes per session', spoken: 'minutes' },
  density: { caption: 'Kg lifted per active minute', spoken: 'kg per active minute' },
} as const;

// A 14-day trend as a chart wants it: leading empty days trimmed, a three-letter weekday on every other
// day counting back from the newest (fourteen do not fit side by side at 11 sp),
// and the "3 days missing" note when some of the days drawn have no reading.
export function trendSeries<T extends { date: string }>(
  days: readonly T[] | undefined,
  read: (day: T) => number | null,
) {
  const rows = (days ?? []).map((day) => ({ date: day.date, value: read(day) }));
  const shown = trimLeadingGaps(rows, (row) => row.value);
  if (!shown) {
    return null;
  }
  return {
    points: shown.map((row) => ({ label: row.date, value: row.value })),
    axisLabels: shown.map((row, index) =>
      (shown.length - 1 - index) % 2 === 0 ? formatDateDisplay(row.date, 'weekday') : '',
    ),
    missing: seriesShape(shown.map((row) => row.value)).coverage,
    // Over every day fetched, as the current app's chip is, not only the days drawn.
    change: weekOverWeekChange(rows.map((row) => row.value)),
  };
}

/** The caption beside a 14-day trend's title: the time frame, then the missing-days note when there is one. */
export function trendTitleCaption(missing: string | null | undefined) {
  return missing ? `14 days · ${missing}` : '14 days';
}

type CalendarDays = Record<string, readonly string[]>;

// The month's training calendar: for each date the names it holds (for a screen reader) and a dot
// per trained session in that session's colour, then one dot in the activity colour for any logged
// activity. Server days and on-device logs merge, whichever date separator they came with.
export function calendarMarks(input: {
  month: string;
  trainedDays: CalendarDays;
  activityDays: CalendarDays;
  activities: readonly { date: string; title: string }[];
  workouts: readonly {
    date: string;
    status: string;
    sessionName: string;
    completedAt?: number | null;
  }[];
  timezone: string;
  sessionColor: (name: string) => string;
  activityColor: string;
}) {
  const trained: Record<string, string[]> = {};
  const active: Record<string, string[]> = {};
  const add = (into: Record<string, string[]>, date: string, names: readonly string[]) => {
    const day = date.replace(/\//g, '-');
    into[day] = [...new Set([...(into[day] ?? []), ...names])];
  };
  for (const [date, names] of Object.entries(input.trainedDays)) add(trained, date, names);
  for (const [date, names] of Object.entries(input.activityDays)) add(active, date, names);
  for (const row of input.activities) {
    if (row.date.startsWith(input.month)) add(active, row.date, [row.title]);
  }
  for (const workout of input.workouts) {
    if (workout.status !== 'completed') continue;
    // #4610: the day it finished, as the server reads it; `date` is the day it started.
    const day = workout.completedAt
      ? toAestDateStr(new Date(workout.completedAt), input.timezone).replace(/\//g, '-')
      : workout.date;
    if (day.startsWith(input.month)) add(trained, day, [workout.sessionName]);
  }
  const markers: Record<string, string[]> = {};
  const dots: Record<string, string[]> = {};
  for (const date of new Set([...Object.keys(trained), ...Object.keys(active)])) {
    markers[date] = [...(trained[date] ?? []), ...(active[date] ?? [])];
    dots[date] = [
      ...(trained[date] ?? []).map(input.sessionColor),
      ...(active[date] ? [input.activityColor] : []),
    ];
  }
  return { markers, dots };
}

export const TONNAGE_TREND_CAPTION = '6-wk tonnage (kg)';
/** A muscle's weekly tonnage as the web card draws it: only with two or more weeks to join up. */
export function muscleTonnageValues(
  trend: { muscles: Record<string, number[]> } | null | undefined,
  muscle: string,
): number[] | null {
  const values = trend?.muscles[muscle];
  return values && values.length >= 2 ? values : null;
}
