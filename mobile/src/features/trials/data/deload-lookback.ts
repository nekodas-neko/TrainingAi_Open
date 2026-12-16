import { z } from 'zod';
import { notEnough } from './not-enough';
import { isEstimatedOneRm } from '@trainingai/shared/1rm';
import { formatDateDisplay, normalizeDateParamIso, shiftDateStr } from '@trainingai/shared/date-utils';
import { formatCount } from '@trainingai/shared/format/number';
import { plural } from '@trainingai/shared/format/plural';
import { STRENGTH_LIFTS, STRENGTH_STANDARDS, strengthLiftForName, type StrengthLift } from '@trainingai/shared/health/strength-standards';
import { mean } from '@trainingai/shared/stats';

/**
 * Deload look-back (#4734): each past deload week, with the best estimated one-rep max of each main lift and
 * the average resting heart rate and HRV over the 14 local days before it and the 14 after. A deload session is
 * one the server stored as the deload phase or flagged an early deload (`/api/deload-lookback`, which also
 * leaves a zero estimate out by `isEstimatedOneRm` and drops the deload sessions' own lifts). Deload
 * sessions 7 days or fewer apart make one deload, up to 21 days from its first session, so a two-week deload is one: its before window ends the day
 * before its first session and its after window starts the day after its last, or after its seventh day if that is later. It compares and counts, and advises nothing.
 */
export const WINDOW = 14;
export const WEEK = 7;
/** One deload runs at most this many days from its first session; a session later than that starts the next one (#4737). */
export const MAX_DELOAD_DAYS = 21;
/** Fewer past deload weeks than this and the screen says so and shows nothing else. */
export const MIN_DELOADS = 3;

export const deloadLookbackSpec = {
  path: '/api/deload-lookback',
  ttl: 300_000,
  // The sessions and lifts are this trial's own read: held in memory, never saved on the phone.
  cache: () => false,
  schema: z.object({
    sessions: z.array(z.object({ date: z.string(), deload: z.boolean(), early: z.boolean() })),
    lifts: z.array(z.object({ date: z.string(), exerciseName: z.string(), estimated1rm: z.number().finite() })),
  }),
};
export type LookbackData = z.infer<typeof deloadLookbackSpec.schema>;
export type BodyRow = { date: string; restingHeartRate?: number | null; hrvMs?: number | null };

export type Deload = { start: string; end: string; early: boolean };

/** The deloads that are over by `today`, newest first. One whose last session is within 7 days of today could still grow, so it is not listed yet. */
export function deloadWeeks(sessions: LookbackData['sessions'], today: string): Deload[] {
  const rows = sessions
    .filter((s) => s.deload)
    .map((s) => ({ date: normalizeDateParamIso(s.date), early: s.early }))
    .filter((s): s is { date: string; early: boolean } => s.date !== null)
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  const weeks: Deload[] = [];
  for (const row of rows) {
    const last = weeks[weeks.length - 1];
    if (last && row.date <= shiftDateStr(last.end, WEEK) && row.date <= shiftDateStr(last.start, MAX_DELOAD_DAYS)) {
      last.end = row.date > last.end ? row.date : last.end;
      last.early ||= row.early;
    } else weeks.push({ start: row.date, end: row.date, early: row.early });
  }
  return weeks.filter((w) => shiftDateStr(w.end, WEEK) < today).reverse();
}

export type LiftChange = { lift: StrengthLift; label: string; exerciseName: string; before: number; after: number; logsBefore: number; logsAfter: number };
export type VitalChange = { before: number | null; after: number | null; daysBefore: number; daysAfter: number };
export type Comparison = {
  deload: Deload;
  /** Both 14-day windows are over, so the comparison is whole. */
  complete: boolean;
  lifts: LiftChange[];
  higher: number;
  lower: number;
  rhr: VitalChange;
  hrv: VitalChange;
};

// A deload is at least a week: one whose sessions were all early in the week still has its easy days after
// them, so the after window starts no sooner than the day after the seventh day.
const lastDeloadDay = (d: Deload) => {
  const weekEnd = shiftDateStr(d.start, WEEK - 1);
  return d.end > weekEnd ? d.end : weekEnd;
};
const windows = (d: Deload) => ({
  before: { from: shiftDateStr(d.start, -WINDOW), to: shiftDateStr(d.start, -1) },
  after: { from: shiftDateStr(lastDeloadDay(d), 1), to: shiftDateStr(lastDeloadDay(d), WINDOW) },
});
const within = (date: string, w: { from: string; to: string }) => date >= w.from && date <= w.to;
const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

export function compareDeload(deload: Deload, data: LookbackData, body: readonly BodyRow[], today: string): Comparison {
  const w = windows(deload);
  const complete = w.after.to < today;
  const lifts: LiftChange[] = [];
  for (const lift of STRENGTH_LIFTS) {
    const rows = data.lifts
      .map((l) => ({ ...l, date: normalizeDateParamIso(l.date) }))
      .filter((l) => l.date !== null && isEstimatedOneRm(l.estimated1rm) && strengthLiftForName(l.exerciseName) === lift);
    const before = rows.filter((l) => within(l.date!, w.before));
    const after = rows.filter((l) => within(l.date!, w.after));
    if (!complete || before.length === 0 || after.length === 0) continue;
    const top = (list: typeof rows) => list.reduce((a, b) => (b.estimated1rm > a.estimated1rm ? b : a));
    lifts.push({
      lift,
      label: STRENGTH_STANDARDS[lift].label,
      exerciseName: top(after).exerciseName,
      before: top(before).estimated1rm,
      after: top(after).estimated1rm,
      logsBefore: before.length,
      logsAfter: after.length,
    });
  }
  const vital = (field: 'restingHeartRate' | 'hrvMs'): VitalChange => {
    const byDate = new Map<string, number>();
    for (const row of body) {
      const date = normalizeDateParamIso(row.date);
      const value = row[field];
      if (date && positive(value) && !byDate.has(date)) byDate.set(date, value);
    }
    const pick = (range: { from: string; to: string }) => [...byDate].filter(([date]) => within(date, range)).map(([, v]) => v);
    const before = pick(w.before);
    const after = complete ? pick(w.after) : [];
    return { before: mean(before), after: mean(after), daysBefore: before.length, daysAfter: after.length };
  };
  return {
    deload,
    complete,
    lifts,
    higher: lifts.filter((l) => l.after > l.before).length,
    lower: lifts.filter((l) => l.after < l.before).length,
    rhr: vital('restingHeartRate'),
    hrv: vital('hrvMs'),
  };
}

export type Lookback = {
  /** Deload weeks that are over, newest first. */
  count: number;
  enough: boolean;
  comparisons: Comparison[];
  /** Deloads whose lifts were compared before and after. */
  compared: number;
  /** Of those, the ones where more lifts rose than fell. */
  higherCount: number;
  sentence: string;
};

export function lookback(data: LookbackData, body: readonly BodyRow[], today: string): Lookback {
  const weeks = deloadWeeks(data.sessions, today);
  if (weeks.length < MIN_DELOADS) {
    return { count: weeks.length, enough: false, comparisons: [], compared: 0, higherCount: 0, sentence: `${notEnough('deloads', weeks.length, MIN_DELOADS)}.` };
  }
  const comparisons = weeks.map((w) => compareDeload(w, data, body, today));
  const comparable = comparisons.filter((c) => c.lifts.length > 0);
  const higherCount = comparable.filter((c) => c.higher > c.lower).length;
  const sentence =
    comparable.length < MIN_DELOADS
      ? comparable.length === 0
        ? 'None of your deloads has the same lift logged before and after.'
        : `Only ${comparable.length} of ${weeks.length} deloads have the same lift logged in the 2 weeks before and after.`
      : `After ${higherCount} of ${comparable.length} deloads your main lifts were higher.`;
  return { count: weeks.length, enough: true, comparisons, compared: comparable.length, higherCount, sentence };
}

export const weekText = (d: Deload) => `${formatDateDisplay(d.start, 'short')} to ${formatDateDisplay(d.end, 'short')}`;
export const kindText = (d: Deload) => (d.early ? 'Early deload' : 'Planned deload');

/** "52 bpm before (9 days), 50 bpm after (11 days)"; a window with no readings says so. */
export function vitalText(v: VitalChange, unit: string): string {
  const side = (value: number | null, days: number, word: string) =>
    value === null ? `no readings ${word}` : `${formatCount(value)} ${unit} ${word} (${plural(days, 'day', 'days')})`;
  return `${side(v.before, v.daysBefore, 'before')}, ${side(v.after, v.daysAfter, 'after')}`;
}

/** "Squat: 100 kg before (3 logs), 105 kg after (2 logs)". The amounts come in already worded, in the person's unit. */
export function liftText(l: LiftChange, before: string, after: string): string {
  return `${l.label}: ${before} before (${plural(l.logsBefore, 'log', 'logs')}), ${after} after (${plural(l.logsAfter, 'log', 'logs')})`;
}
