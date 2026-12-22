import { readStored } from './damaged';
import { z } from 'zod';
import { daysBetweenDateStrs, normalizeDateParamIso, shiftDateStr, weekStartForDay } from '@trainingai/shared/date-utils';
import { formatDistanceKm } from '@trainingai/shared/format/units';
import { plural } from '@trainingai/shared/format/plural';
import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';
import { parseDecimalInput } from '../../../shared/decimal-input.ts';
import { weeklyMileage } from './run-mileage.ts';
import type { CountedRow, LiftingSession } from './shared-reads.ts';

/**
 * Weekly targets (#4809): up to three numbers the person sets for the week, and where this week and last week
 * stand against each. Sessions, run kilometres and days food logging was marked complete come from the reads
 * other Trials already make. Weeks run Monday to Sunday on local day strings (`weekStartForDay`), so a
 * daylight-saving change cannot move a day. The targets are kept on this phone under the account's key, are
 * read by no score, and a missed week brings no penalty and no streak line.
 */
export const WEEKLY_TARGETS_KEY = 'trials.weekly-targets.v1';

export type WeeklyTargets = { sessions: number | null; runKm: number | null; completeDays: number | null };
export const emptyWeeklyTargets = (): WeeklyTargets => ({ sessions: null, runKm: null, completeDays: null });

export type TargetKey = keyof WeeklyTargets;
export const TARGET_KEYS: readonly TargetKey[] = ['sessions', 'runKm', 'completeDays'];

/** The most a typed target may be: a week has 7 days, and no one lifts more than twice a day or runs further than this. */
export const TARGET_MAX: Record<TargetKey, number> = { sessions: 14, runKm: 500, completeDays: 7 };

export const TARGET_LABEL: Record<TargetKey, string> = {
  sessions: 'Lifting sessions',
  runKm: 'Run kilometres',
  completeDays: 'Days food logging complete',
};

const whole = (max: number) => z.number().int().min(1).max(max).nullable().catch(null);
const schema = z.object({
  sessions: whole(TARGET_MAX.sessions),
  runKm: z.number().finite().gt(0).max(TARGET_MAX.runKm).nullable().catch(null),
  completeDays: whole(TARGET_MAX.completeDays),
});

/** What is on the phone; one damaged figure is dropped alone, so it never takes the other two with it. */
export function parseWeeklyTargets(raw: string | null): WeeklyTargets {
  if (!raw) return emptyWeeklyTargets();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return emptyWeeklyTargets();
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return emptyWeeklyTargets();
  const result = schema.safeParse(parsed);
  return result.success ? result.data : emptyWeeklyTargets();
}

/** A storage failure throws: it is not "nothing saved" (#4824). The caller shows it and never writes over the key. */
export async function readWeeklyTargets(storage: ScopedStorage): Promise<WeeklyTargets> {
  return readStored(storage, WEEKLY_TARGETS_KEY, parseWeeklyTargets, undefined, (v) => JSON.stringify(v));
}
export const saveWeeklyTargets = (storage: ScopedStorage, value: WeeklyTargets) =>
  storage.set(WEEKLY_TARGETS_KEY, JSON.stringify(value));

/** A typed target for one figure, or null when it is not a valid one: whole numbers for sessions and days, up to 2 decimals for kilometres. */
export function targetFromInput(key: TargetKey, text: string): number | null {
  const value = parseDecimalInput(text);
  if (value === null || !Number.isFinite(value) || value <= 0 || value > TARGET_MAX[key]) return null;
  if (key === 'runKm') return Math.round(value * 100) / 100;
  return Number.isInteger(value) ? value : null;
}

/** Where the week stands on one figure. */
export type WeekFigure = { done: number; target: number | null; lastWeek: number };
export type WeekProgress = {
  weekStart: string;
  /** Days left in the week counting today: 7 on Monday, 1 on Sunday. */
  daysLeft: number;
  sessions: WeekFigure;
  runKm: WeekFigure;
  completeDays: WeekFigure;
};

const dayOf = (date: string) => normalizeDateParamIso(date);

/** How many of the rows fall on a day from `from` to `to`, both included. */
function countDays<T extends { date: string }>(rows: readonly T[], from: string, to: string, keep: (row: T) => boolean = () => true) {
  return rows.filter((row) => {
    const day = dayOf(row.date);
    return !!day && day >= from && day <= to && keep(row);
  }).length;
}

/**
 * This week and last week against the targets. A day after today counts for nothing. The run figure reuses
 * Weekly run mileage's week sums, so the two Trials never disagree on a week's kilometres.
 */
export function weekProgress(
  targets: WeeklyTargets,
  today: string,
  lifts: readonly Pick<LiftingSession, 'date'>[],
  runs: readonly { date: string; activityType: string; distanceKm?: number | null }[],
  counted: readonly Pick<CountedRow, 'date' | 'foodLoggingComplete'>[],
): WeekProgress {
  const weekStart = weekStartForDay(today);
  const lastStart = shiftDateStr(weekStart, -7);
  const lastEnd = shiftDateStr(weekStart, -1);
  const [thisWeek, lastWeek] = weeklyMileage(runs, today);
  const figure = (key: TargetKey, done: number, last: number): WeekFigure => ({ done, target: targets[key], lastWeek: last });
  return {
    weekStart,
    daysLeft: 7 - daysBetweenDateStrs(weekStart, today),
    sessions: figure('sessions', countDays(lifts, weekStart, today), countDays(lifts, lastStart, lastEnd)),
    runKm: figure('runKm', thisWeek?.km ?? 0, lastWeek?.km ?? 0),
    completeDays: figure(
      'completeDays',
      countDays(counted, weekStart, today, (row) => row.foodLoggingComplete),
      countDays(counted, lastStart, lastEnd, (row) => row.foodLoggingComplete),
    ),
  };
}

const figureWords = (key: TargetKey, value: number) => {
  if (key === 'runKm') return formatDistanceKm(value);
  return key === 'sessions' ? plural(value, 'session', 'sessions') : plural(value, 'day', 'days');
};
const bare = (key: TargetKey, value: number) => (key === 'runKm' ? formatDistanceKm(value, { unit: false }) : String(value));

/** "2 of 3", "12.4 of 20.0 km"; just the count when there is no target. */
export function progressText(key: TargetKey, figure: WeekFigure): string {
  if (figure.target === null) return figureWords(key, figure.done);
  return key === 'runKm'
    ? `${bare(key, figure.done)} of ${formatDistanceKm(figure.target)}`
    : `${figure.done} of ${figure.target}`;
}

/** The bar's fill from 0 to 1; a week past its target stays full, and no target is an empty bar. */
export const barFraction = (figure: WeekFigure): number =>
  figure.target === null || figure.target <= 0 ? 0 : Math.min(1, Math.max(0, figure.done / figure.target));

/** "Last week: 3 sessions", "Last week: 18.0 km". */
export const lastWeekText = (key: TargetKey, figure: WeekFigure) => `Last week: ${figureWords(key, figure.lastWeek)}`;

export const daysLeftText = (daysLeft: number) => (daysLeft <= 1 ? 'Last day of the week' : `${daysLeft} days left`);

/** One target as a row: its title, the figures line, last week's, and the whole read for TalkBack. */
export function targetRow(key: TargetKey, figure: WeekFigure, daysLeft: number) {
  const title = TARGET_LABEL[key];
  const text = figure.target === null ? `${figureWords(key, figure.done)} so far, no target set` : progressText(key, figure);
  const last = lastWeekText(key, figure);
  const left = daysLeftText(daysLeft);
  return {
    key,
    title,
    text,
    last,
    left,
    fraction: barFraction(figure),
    label: `${title}: ${text}${figure.target !== null && key !== 'runKm' ? ` ${key === 'sessions' ? 'sessions' : 'days'}` : ''}. ${left}. ${last}.`,
  };
}

export const WEEKLY_TARGETS_NOTE =
  'Weeks run Monday to Sunday in your time zone. A missed week has no penalty and no streak. A target is a number you can change at any time, and nothing in your plan or scores reads it.';
export const WEEKLY_LOCAL_NOTE =
  'Your targets are kept on this phone only. They are not sent anywhere and are lost if the app is reinstalled. Turning this Trial off keeps them.';
