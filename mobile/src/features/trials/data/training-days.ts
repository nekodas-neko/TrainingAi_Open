import { normalizeDateParamIso, shiftDateStr } from '@trainingai/shared/date-utils';
import { notEnough } from './not-enough';
import { formatCount, formatKcal } from '@trainingai/shared/format/number';
import { plural } from '@trainingai/shared/format/plural';
import { groupedComparison, type GroupResult } from '@trainingai/shared/health/grouped-comparison';
import { MIN_GROUP_N } from '@trainingai/shared/health/correlation';
import { bpm, figureText, ms, withheldLine } from './group-text';
import { liftingSessionsSpec } from './readiness-lifts';
import { durationText } from './sleep-debt';
import {
  finitePositive,
  recordedSteps,
  perDay,
  usableNightsOf,
  windowRange,
  type Point,
  type WeekBodyRow,
  type WeekCountedDay,
  type WeekNight,
} from './weekday-weekend';

/**
 * Training days versus rest days (#4762): the 56 days ending yesterday, split into days you lifted or logged a
 * run and days you did neither. It differs from Weekday versus weekend: the split is what you did, not the
 * calendar. It adds no rule of its own. The grouping, the average and the 5-day floor are `groupedComparison`;
 * the days a night, a calorie figure or a step count may count on are the ones Weekday versus weekend uses
 * (`perDay`, `usableNightsOf`, days marked complete only), so the two trials cannot disagree about a night.
 * A night and the morning readings belong to the day before them: a training day's sleep and HRV are the night
 * after it and the next morning's. Association only; it advises nothing and changes no score.
 */
export const GROUPS = ['training', 'rest'] as const;
export type Day = (typeof GROUPS)[number];
export const GROUP_LABEL: Record<Day, string> = { training: 'Training days', rest: 'Rest days' };
type Metric = 'calories' | 'protein' | 'steps' | 'sleep' | 'hrv' | 'rhr';
const METRICS: readonly Metric[] = ['calories', 'protein', 'steps', 'sleep', 'hrv', 'rhr'];

/** The lifting sessions: the shared read (180 days, held in memory only); the trial cuts its own window from it. */
export const trainingLiftsSpec = liftingSessionsSpec;

type RunLog = { date: string; activityType: string };
type LiftRow = { date: string };
export type TrainingBodyRow = WeekBodyRow & { restingHeartRate?: number | null; hrvMs?: number | null };

/** Local days with a lifting session or a logged run. A day with both counts once. */
export function trainedDays(lifts: readonly LiftRow[], runs: readonly RunLog[]): Set<string> {
  const days = new Set<string>();
  for (const l of lifts) {
    const d = normalizeDateParamIso(l.date);
    if (d) days.add(d);
  }
  for (const r of runs) {
    const d = r.activityType === 'run' ? normalizeDateParamIso(r.date) : null;
    if (d) days.add(d);
  }
  return days;
}

const byDate = (points: readonly Point[]) => new Map(points.map((p) => [p.date, p.value]));

export type TrainingDays = {
  from: string;
  to: string;
  groups: GroupResult<Day, Metric>[];
  sentence: string;
};

export function trainingDays(
  today: string,
  lifts: readonly LiftRow[],
  runs: readonly RunLog[],
  counted: readonly WeekCountedDay[],
  body: readonly TrainingBodyRow[],
  nights: readonly WeekNight[],
): TrainingDays {
  const { from, to } = windowRange(today);
  const trained = trainedDays(lifts, runs);
  const complete = counted.filter((d) => !d.isToday && d.foodLoggingComplete);
  // One value per local day. Intake and steps belong to the day; the night and the morning to the day before.
  const calories = byDate(perDay(complete, today, (d) => d.calories));
  const protein = byDate(perDay(complete, today, (d) => d.proteinG));
  const steps = byDate(perDay(body, today, (r) => recordedSteps(r.steps)));
  const afterBody = (field: 'hrvMs' | 'restingHeartRate') =>
    byDate(perDayReaching(body, today, (r) => (finitePositive(r[field]) ? (r[field] as number) : null)));
  const hrv = afterBody('hrvMs');
  const rhr = afterBody('restingHeartRate');
  const sleep = byDate(perDayReaching(usableNightsOf(nights), today, (n) => (finitePositive(n.durationHours) ? n.durationHours * 60 : null)));
  const rows: { group: Day; values: Record<Metric, number | null> }[] = [];
  for (let d = from; d <= to; d = shiftDateStr(d, 1)) {
    const next = shiftDateStr(d, 1);
    rows.push({
      group: trained.has(d) ? 'training' : 'rest',
      values: {
        calories: calories.get(d) ?? null,
        protein: protein.get(d) ?? null,
        steps: steps.get(d) ?? null,
        sleep: sleep.get(next) ?? null,
        hrv: hrv.get(next) ?? null,
        rhr: rhr.get(next) ?? null,
      },
    });
  }
  const groups = groupedComparison(rows, GROUPS, METRICS);
  return { from, to, groups, sentence: summaryLine(groups) };
}

/** `perDay` for a read dated the day after a window day: the window's last day is yesterday, so it may reach today. */
function perDayReaching<T extends { date: string }>(rows: readonly T[], today: string, value: (row: T) => number | null): Point[] {
  const seen = new Set<string>();
  const out: Point[] = [];
  const last = today;
  const first = shiftDateStr(windowRange(today).from, 1);
  for (const row of rows) {
    const date = normalizeDateParamIso(row.date);
    if (!date || date < first || date > last || seen.has(date)) continue;
    const v = value(row);
    if (v === null) continue;
    seen.add(date);
    out.push({ date, value: v });
  }
  return out;
}

const mean = (g: GroupResult<Day, Metric>, m: Metric) => g.metrics[m].mean;

/** The one line comparing the groups: each figure both groups have enough days for, training minus rest. */
export function summaryLine(groups: readonly GroupResult<Day, Metric>[]): string {
  const t = groups.find((g) => g.group === 'training')!;
  const r = groups.find((g) => g.group === 'rest')!;
  const sign = (n: number) => (n > 0 ? '+' : '−');
  const part = (m: Metric, render: (abs: number) => string): string | null => {
    const a = mean(t, m);
    const b = mean(r, m);
    if (a === null || b === null) return null;
    const diff = Math.round(a - b);
    if (diff === 0) return `${LINE_NAME[m]} about the same`;
    return `${sign(diff)}${render(Math.abs(diff))}${m === 'calories' ? '' : ` ${LINE_NAME[m]}`}`;
  };
  const parts = [
    part('calories', (n) => formatKcal(n)),
    part('protein', (n) => `${formatCount(n)} g`),
    part('steps', (n) => formatCount(n)),
    part('sleep', (n) => durationText(n)),
    part('hrv', ms),
    part('rhr', bpm),
  ].filter((p): p is string => p !== null);
  if (parts.length > 0) return `Training days compared with rest days: ${parts.join(', ')}.`;
  // "Not enough" only when a group really has fewer days than the floor; otherwise no one figure has enough on both sides (#4839).
  const fewest = Math.min(t.days, r.days);
  return fewest < MIN_GROUP_N
    ? `${notEnough('days', fewest, MIN_GROUP_N, 'in each group')}.`
    : 'No one figure is logged on enough training days and rest days to compare yet.';
}
const LINE_NAME: Record<Metric, string> = {
  calories: 'calories',
  protein: 'protein',
  steps: 'steps',
  sleep: 'sleep',
  hrv: 'HRV',
  rhr: 'resting heart rate',
};

/** The six figures of a group, in the order they are shown. */
export const DAY_FIGURES: readonly { key: Metric; label: string; render: (mean: number) => string }[] = [
  { key: 'calories', label: 'Calories', render: (n) => formatKcal(n) },
  { key: 'protein', label: 'Protein', render: (n) => `${formatCount(n)} g` },
  { key: 'steps', label: 'Steps', render: (n) => formatCount(n) },
  { key: 'sleep', label: 'Sleep that night', render: durationText },
  { key: 'hrv', label: 'Next-morning HRV', render: ms },
  { key: 'rhr', label: 'Next-morning resting heart rate', render: bpm },
];

/** One group's figure with its count, or why there is none: the group has too few days, or this figure has. */
export function dayFigureText(g: GroupResult<Day, Metric>, key: Metric): string {
  if (!g.enough) return withheldLine(g.days, 'days');
  return figureText(g.metrics[key], ['day', 'days'], DAY_FIGURES.find((figure) => figure.key === key)!.render);
}

/** One group read whole, for the screen and for TalkBack: its name, its days, then each figure with its own count. */
export function dayLines(g: GroupResult<Day, Metric>): { title: string; lines: string[]; label: string } {
  const title = GROUP_LABEL[g.group];
  if (!g.enough) {
    const lines = [withheldLine(g.days, 'days')];
    return { title, lines, label: `${title}: ${lines[0]}.` };
  }
  const lines = DAY_FIGURES.map((figure) => `${figure.label}: ${dayFigureText(g, figure.key)}`);
  return { title, lines, label: `${title}, ${plural(g.days, 'day', 'days')}. ${lines.join('. ')}.` };
}

export const FLOOR_NOTE = `A group needs at least ${MIN_GROUP_N} days before a figure shows. Calories and protein use only days marked complete.`;
export const HOW_DIFFERENT =
  'This is not the Weekend tab: that splits the calendar, this splits what you did. A training day is one with a lifting session or a logged run; every other day in the 8 weeks is a rest day. Sleep, HRV and resting heart rate are the night after and the next morning. Today is left out. A comparison, not a score. Nothing in the app reads it.';
