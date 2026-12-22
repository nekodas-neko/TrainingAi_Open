import { isEstimatedOneRm } from '@trainingai/shared/1rm';
import { daysBetweenDateStrs, formatDateDisplay, shiftDateStr, toAestDay } from '@trainingai/shared/date-utils';
import { formatKg } from '@trainingai/shared/format/units';
import { formatCount } from '@trainingai/shared/format/number';
import { dotsPoints, type DotsSex } from '@trainingai/shared/health/dots';
import { strengthLiftForName, type StrengthLift } from '@trainingai/shared/health/strength-standards';
import { dayOf } from './rep-records';
import { DOTS_GLOSS, E1RM_GLOSS } from './terms.ts';

/**
 * Big-three total and DOTS (#4782): the best estimated one-rep max of the squat, bench press and deadlift added into
 * a total, beside body weight and the DOTS score for that total, at points 30 days apart over the last 12 months.
 * A lift is the one `strengthLiftForName` names (an exact name, so a front squat or incline press is another lift,
 * the identity Strength levels uses). A lift's best on a day is the highest estimate from a session on or before it,
 * from the lift's records (its all-time best, with its date) and its latest 20 sessions; a deload session carries no
 * estimate. A point needs all three lifts and a body weight (the latest weigh-in on or before it, looking back 90
 * days, the server's `bodyweightKgAtOrBefore` rule). The maxes are estimates, never tested lifts.
 */
export const BIG_THREE: readonly StrengthLift[] = ['squat', 'bench-press', 'deadlift'];
export const POINTS = 13;
export const POINT_GAP_DAYS = 30;
const BODYWEIGHT_LOOKBACK_DAYS = 90;

export type Estimate = { day: string; oneRmKg: number };
export type WeightRow = { date: string; weightKg?: number | null };
export type RecordRow = { exerciseName: string; estimated1rm: number; achievedAt: string };
export type HistoryRow = { date: string; estimated1rm: number | null; isDeload: boolean };

/** The exercise names the records hold for each big-three lift (the history is read under each). */
export function bigThreeNames(records: readonly RecordRow[]): Record<string, string | null> {
  const best = new Map<StrengthLift, RecordRow>();
  for (const record of records) {
    const lift = strengthLiftForName(record.exerciseName);
    if (!lift || !BIG_THREE.includes(lift) || !isEstimatedOneRm(record.estimated1rm)) continue;
    const held = best.get(lift);
    if (!held || record.estimated1rm > held.estimated1rm) best.set(lift, record);
  }
  return Object.fromEntries(BIG_THREE.map((lift) => [lift, best.get(lift)?.exerciseName ?? null]));
}

/** Every dated estimate known for each big-three lift: the records, and the sessions read from each lift's history. */
export function estimatesByLift(
  records: readonly RecordRow[],
  histories: Partial<Record<StrengthLift, readonly HistoryRow[]>>,
  timezone: string | null | undefined,
): Record<StrengthLift, Estimate[]> {
  const out = Object.fromEntries(BIG_THREE.map((lift) => [lift, [] as Estimate[]])) as Record<StrengthLift, Estimate[]>;
  for (const record of records) {
    const lift = strengthLiftForName(record.exerciseName);
    const at = new Date(record.achievedAt);
    if (!lift || !BIG_THREE.includes(lift) || !isEstimatedOneRm(record.estimated1rm) || Number.isNaN(at.getTime())) continue;
    out[lift].push({ day: toAestDay(at, timezone ?? undefined), oneRmKg: record.estimated1rm });
  }
  for (const lift of BIG_THREE) {
    for (const row of histories[lift] ?? []) {
      const day = dayOf(row.date);
      if (row.isDeload || !isEstimatedOneRm(row.estimated1rm) || !/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
      out[lift].push({ day, oneRmKg: row.estimated1rm });
    }
  }
  return out;
}

/** The highest estimate on or before `day`, with the day it was set; null when none. */
export function bestOnOrBefore(estimates: readonly Estimate[], day: string): Estimate | null {
  let best: Estimate | null = null;
  for (const e of estimates) {
    if (e.day > day) continue;
    if (!best || e.oneRmKg > best.oneRmKg || (e.oneRmKg === best.oneRmKg && e.day < best.day)) best = e;
  }
  return best;
}

/** The latest weigh-in on or before `day` within 90 days of it, from the year of body rows. */
export function bodyweightAtOrBefore(rows: readonly WeightRow[], day: string): number | null {
  const from = shiftDateStr(day, -BODYWEIGHT_LOOKBACK_DAYS);
  let found: { date: string; kg: number } | null = null;
  for (const row of rows) {
    const date = dayOf(row.date);
    const kg = row.weightKg;
    if (typeof kg !== 'number' || !Number.isFinite(kg) || kg <= 0 || date > day || date < from) continue;
    if (!found || date > found.date) found = { date, kg };
  }
  return found?.kg ?? null;
}

export type BigThreePoint = {
  day: string;
  bests: Record<StrengthLift, number>;
  /** The day each max was set (the day of the session or record it comes from). */
  bestDays: Record<StrengthLift, string>;
  totalKg: number;
  bodyweightKg: number;
  dots: number;
};

/** The points 30 days apart ending today, oldest first; a day with a lift or a weigh-in missing is left out. */
export function bigThreeSeries(
  estimates: Record<StrengthLift, readonly Estimate[]>,
  weights: readonly WeightRow[],
  sex: DotsSex,
  today: string,
): BigThreePoint[] {
  const out: BigThreePoint[] = [];
  for (let i = POINTS - 1; i >= 0; i -= 1) {
    const day = shiftDateStr(today, -i * POINT_GAP_DAYS);
    const found = BIG_THREE.map((lift) => bestOnOrBefore(estimates[lift], day));
    const bodyweightKg = bodyweightAtOrBefore(weights, day);
    if (found.some((f) => !f) || bodyweightKg === null) continue;
    const bests = Object.fromEntries(BIG_THREE.map((lift, index) => [lift, found[index]!.oneRmKg])) as Record<StrengthLift, number>;
    const bestDays = Object.fromEntries(BIG_THREE.map((lift, index) => [lift, found[index]!.day])) as Record<StrengthLift, string>;
    const totalKg = BIG_THREE.reduce((sum, lift) => sum + bests[lift], 0);
    const dots = dotsPoints(sex, bodyweightKg, totalKg);
    if (dots !== null) out.push({ day, bests, bestDays, totalKg, bodyweightKg, dots });
  }
  return out;
}

/** The day a max was set: "12 Mar", with its year when that is not the card's year ("12 Mar 2025"). */
const setOn = (day: string, asOf: string) =>
  day.slice(0, 4) === asOf.slice(0, 4) ? formatDateDisplay(day, 'short') : `${formatDateDisplay(day, 'short')} ${day.slice(0, 4)}`;

/** A max with the day it was set, as it shows: "150 kg est., 12 Mar". */
export const maxText = (kg: number, day: string, asOf: string) => `${formatKg(kg, { trim: true })} est., ${setOn(day, asOf)}`;

/** The same, as TalkBack reads it. */
export const maxLabel = (liftLabel: string, kg: number, day: string, asOf: string) =>
  `${liftLabel}, best estimated one-rep max ${formatKg(kg, { trim: true })}, set on ${setOn(day, asOf)}`;

export const dotsText = (dots: number) => formatCount(dots, { decimals: 1 });

export const BIG_THREE_BASIS =
  `${E1RM_GLOSS} ${DOTS_GLOSS} The maxes are estimated from your logged sets, not tested lifts. Each is the best estimate to that day, found in the lift’s last 20 sessions and its record, for a lift named exactly Squat, Bench press or Deadlift; its date is shown beside it, and an older best that is neither in the last 20 sessions nor the record is not seen. The published men’s and women’s constants are used, and nothing in the app reads the figure. Points are 30 days apart; one is left out when a lift or a weigh-in in the 90 days before it is missing. Never shown to friends.`;

/** One point read whole for TalkBack: "5 Dec: total 400 kg, body weight 80 kg, 330.5 DOTS score". */
export function pointLabel(p: BigThreePoint, today: string): string {
  const when = p.day === today ? 'Today' : `${formatDateDisplay(p.day, 'short')}, ${daysBetweenDateStrs(p.day, today)} days ago`;
  return `${when}: total ${formatKg(p.totalKg, { trim: true })}, body weight ${formatKg(p.bodyweightKg, { trim: true })}, ${dotsText(p.dots)} DOTS score`;
}

/** The series as a line's points, with the count of points spoken by the chart. */
export const chartPoints = (series: readonly BigThreePoint[], today: string) =>
  series.map((p) => ({ label: p.day === today ? 'Today' : formatDateDisplay(p.day, 'short'), value: Math.round(p.dots * 10) / 10 }));

export const pointsCountLine = (series: readonly BigThreePoint[]) =>
  series.length === 0 ? 'No month has all three lifts and a weigh-in yet.' : `${series.length} of ${POINTS} points have all three lifts and a weigh-in.`;
