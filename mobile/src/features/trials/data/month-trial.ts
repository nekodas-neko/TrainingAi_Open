import { toAestDay } from '@trainingai/shared/date-utils';
import { formatKg, formatHoursMinutes } from '@trainingai/shared/format/units';
import { plural } from '@trainingai/shared/format/plural';
import { computeDayStreak, DEFAULT_MAX_REST_GAP } from '@trainingai/shared/workout/day-streak';
import { z } from 'zod';
import { formatVolumeKg } from '@trainingai/shared/format/number';
import { sleepAverages } from '@trainingai/shared/profile/measured-overview';

export type MonthChoice = 'current' | 'previous';

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

const pad = (value: number) => String(value).padStart(2, '0');

export type MonthWindow = {
  choice: MonthChoice;
  year: number;
  /** 1 to 12. */
  month: number;
  name: string;
  /** The first and last local day of the month, `yyyy-MM-dd`. */
  first: string;
  last: string;
  /** The last local day that counts: today for the month so far, the last day for a finished month. */
  through: string;
};

/**
 * The month on screen, by local calendar day: the month `today` falls in, or the one before it. Days
 * are compared as `yyyy-MM-dd` text, so no instant and no `now − N days` decides a boundary.
 */
export function monthWindow(today: string, choice: MonthChoice): MonthWindow {
  const [thisYear, thisMonth] = today.split('-').map(Number);
  const index = thisYear * 12 + (thisMonth - 1) - (choice === 'previous' ? 1 : 0);
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const last = `${year}-${pad(month)}-${pad(days)}`;
  return {
    choice,
    year,
    month,
    name: MONTH_NAMES[month - 1],
    first: `${year}-${pad(month)}-01`,
    last,
    through: choice === 'current' ? today : last,
  };
}

/**
 * The year review read for one month (`/api/year-review?from=&to=`, #4625): total volume and the PRs set
 * in it, for a month that is over as for the one so far. The window is the whole calendar month for both,
 * so the saved copy keeps one key for the month instead of one per day.
 */
export const monthReviewSpec = (window: MonthWindow) => ({
  path: '/api/year-review',
  query: { from: window.first, to: window.last },
  ttl: 1_800_000,
  schema: z.object({
    totalVolumeKg: z.number(),
    prCount: z.number(),
    window: z.object({ from: z.string(), to: z.string() }).nullish(),
  }),
});

export type MonthReview = { totalVolumeKg: number; prCount: number };

/**
 * The answer, only if it is for this month. A server that predates the window ignores `from` and `to`
 * and answers the whole year: that answer carries no `window`, and is dropped here rather than shown as a month.
 */
export function monthReviewFor(
  window: MonthWindow,
  answer: { totalVolumeKg: number; prCount: number; window?: { from: string; to: string } | null } | null | undefined,
): MonthReview | null {
  if (!answer?.window || answer.window.from !== window.first || answer.window.to !== window.last) return null;
  return { totalVolumeKg: answer.totalVolumeKg, prCount: answer.prCount };
}

/** The review views of the months a trial may have saved: last year's twelve and the two around them. */
export function monthReviewViews(now: Date = new Date()) {
  const views: { path: string; query: Record<string, string> }[] = [];
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  for (let back = -1; back <= 14; back++) {
    const [y, m] = today.split('-').map(Number);
    const index = y * 12 + (m - 1) - back;
    const { path, query } = monthReviewSpec(monthWindow(`${Math.floor(index / 12)}-${pad((index % 12) + 1)}-01`, 'current'));
    views.push({ path, query });
  }
  return views;
}

export const inMonth = (window: MonthWindow, day: string) => day >= window.first && day <= window.through;

type Row = { date: string; [field: string]: unknown };

export type MonthFigures = {
  sessions: number;
  trainedDays: number;
  /** The longest run of trained days inside the month, rest days allowed as Home counts them. Null with no session. */
  longestStreak: number | null;
  /** Last weigh-in of the month minus the first, kg, with both days; null with fewer than two weigh-in days. */
  weight: { changeKg: number; from: string; to: string } | null;
  /** Mean sleep over the month's nights; null when the phone holds none (a month the sleep read does not reach). */
  sleep: { hours: number; nights: number } | null;
  /** Exercises whose current best was set this month; null when this month's count cannot be known. */
  records: number | null;
  /** Total volume and PRs of the month from the year review read; null when the server did not answer for this month. */
  review: MonthReview | null;
};

const dashed = (day: string) => day.replace(/\//g, '-');

/** Sessions and trained days in the month, from the calendar read (`yyyy-MM-dd` or `yyyy/MM/dd` keys). */
export function monthSessions(trainedDays: Record<string, readonly string[]>, window: MonthWindow) {
  let sessions = 0;
  const days = new Set<string>();
  for (const [key, names] of Object.entries(trainedDays)) {
    const day = dashed(key);
    if (!inMonth(window, day) || names.length === 0) continue;
    sessions += names.length;
    days.add(day);
  }
  return { sessions, days: [...days].sort() };
}

/** First to last weigh-in in the month; a day without a real weight is not a weigh-in. */
export function monthWeight(rows: readonly Row[], window: MonthWindow) {
  const byDay = new Map<string, number>();
  for (const row of rows) {
    const value = row.weightKg;
    if (typeof value === 'number' && Number.isFinite(value) && value > 0 && inMonth(window, row.date)) byDay.set(row.date, value);
  }
  const days = [...byDay.keys()].sort();
  if (days.length < 2) return null;
  const from = days[0];
  const to = days[days.length - 1];
  return { changeKg: byDay.get(to)! - byDay.get(from)!, from, to };
}

type MonthNight = {
  date: string;
  durationHours?: number | null;
  provisional?: boolean;
  partialNightAt?: string | null;
  recordingIncomplete?: boolean | null;
};

/**
 * Average sleep over the month's finished nights, by the app's one definition (`sleepAverages`, as
 * Profile shows it): a partial night counts as a night but not in the hours. Null when there are none.
 */
export function monthSleep(nights: readonly MonthNight[], window: MonthWindow) {
  const partial = (night: MonthNight) => night.partialNightAt != null || night.recordingIncomplete === true;
  // A row with no hours is no night at all, unless it is a partial night (which counts as a night).
  const month = nights.filter(
    (night) =>
      !night.provisional &&
      inMonth(window, night.date) &&
      (partial(night) || (typeof night.durationHours === 'number' && night.durationHours > 0)),
  );
  const averages = sleepAverages(
    month.map((night) => ({
      date: night.date,
      durationHours: typeof night.durationHours === 'number' && night.durationHours > 0 ? night.durationHours : null,
      efficiency: null,
      sleepStart: null,
      lowestHeartRate: null,
      respiratoryRate: null,
      partialNightAt: night.partialNightAt ?? null,
      recordingIncomplete: night.recordingIncomplete ?? null,
    })),
  );
  if (!averages || averages.durationHours === null) return null;
  return { hours: averages.durationHours, nights: averages.nights };
}

/**
 * How many exercises have their current best set this month. The records read keeps only the current best
 * of each exercise, so a month that is over can have lost some to a later best: this is for the month so
 * far only, and a finished month is left off rather than undercounted.
 */
export function monthRecords(
  records: readonly { exerciseName: string; achievedAt: string }[],
  window: MonthWindow,
  timezone: string | null | undefined,
): number | null {
  if (window.choice !== 'current') return null;
  const names = new Set<string>();
  for (const record of records) {
    const achieved = new Date(record.achievedAt);
    if (Number.isNaN(achieved.getTime())) continue;
    if (inMonth(window, toAestDay(achieved, timezone ?? undefined))) names.add(record.exerciseName);
  }
  return names.size;
}

export function monthFigures(input: {
  window: MonthWindow;
  trainedDays: Record<string, readonly string[]>;
  bodyRows: readonly Row[] | null;
  sleepNights: readonly MonthNight[] | null;
  records: readonly { exerciseName: string; achievedAt: string }[] | null;
  review?: MonthReview | null;
  timezone: string | null | undefined;
  /** The rest days the person's schedule allows between sessions (`streakRestGapFor`), as Home counts. */
  maxRestGap?: number;
}): MonthFigures {
  const { window } = input;
  const { sessions, days } = monthSessions(input.trainedDays, window);
  return {
    sessions,
    trainedDays: days.length,
    longestStreak: days.length ? computeDayStreak(days, window.through, input.maxRestGap ?? DEFAULT_MAX_REST_GAP).best : null,
    weight: input.bodyRows ? monthWeight(input.bodyRows, window) : null,
    // The sleep read covers the last 30 days: it cannot speak for a month that began before that.
    sleep: window.choice === 'current' && input.sleepNights ? monthSleep(input.sleepNights, window) : null,
    records: input.records ? monthRecords(input.records, window, input.timezone) : null,
    review: input.review ?? null,
  };
}

const signedKg = (kg: number) => {
  const text = formatKg(Math.abs(kg), { unit: false });
  return `${kg > 0 && Number(text) !== 0 ? '+' : kg < 0 && Number(text) !== 0 ? '−' : ''}${text} kg`;
};

/** The figures that are there, as label and value, in the order shown. A missing figure is not a row. */
export function monthRows(figures: MonthFigures) {
  const rows: { key: string; label: string; value: string }[] = [
    { key: 'sessions', label: 'Sessions', value: String(figures.sessions) },
  ];
  if (figures.longestStreak !== null) rows.push({ key: 'streak', label: 'Longest streak', value: plural(figures.longestStreak, 'day', 'days') });
  if (figures.review) rows.push({ key: 'volume', label: 'Total volume', value: formatVolumeKg(figures.review.totalVolumeKg) });
  if (figures.review) rows.push({ key: 'prs', label: 'PRs set', value: String(figures.review.prCount) });
  else if (figures.records !== null) rows.push({ key: 'records', label: 'Exercises with a new best', value: String(figures.records) });
  if (figures.sleep) rows.push({ key: 'sleep', label: 'Average sleep', value: formatHoursMinutes(figures.sleep.hours * 60) });
  if (figures.weight) rows.push({ key: 'weight', label: 'Weight change', value: signedKg(figures.weight.changeKg) });
  return rows;
}

/** The short text the Share sheet carries: "December so far: 14 sessions, longest streak 5 days, ...". */
export function monthShareText(window: MonthWindow, figures: MonthFigures): string {
  const parts = [plural(figures.sessions, 'session', 'sessions')];
  if (figures.longestStreak !== null) parts.push(`longest streak ${plural(figures.longestStreak, 'day', 'days')}`);
  if (figures.review) {
    parts.push(`${formatVolumeKg(figures.review.totalVolumeKg)} lifted`);
    parts.push(plural(figures.review.prCount, 'PR', 'PRs'));
  } else if (figures.records !== null) parts.push(`${plural(figures.records, 'exercise', 'exercises')} with a new best`);
  if (figures.sleep) parts.push(`average sleep ${formatHoursMinutes(figures.sleep.hours * 60)}`);
  if (figures.weight) parts.push(`weight ${signedKg(figures.weight.changeKg)}`);
  return `${window.name}${window.choice === 'current' ? ' so far' : ''}: ${parts.join(', ')}.`;
}
