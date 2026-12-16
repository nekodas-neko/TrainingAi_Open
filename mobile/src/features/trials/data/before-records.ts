import { isEstimatedOneRm } from '@trainingai/shared/1rm';
import { daysBetweenDateStrs, formatDateDisplay, normalizeDateParamIso, shiftDateStr, toAestDay } from '@trainingai/shared/date-utils';
import { formatCount } from '@trainingai/shared/format/number';
import { hrvBaselineDeviationPct } from '@trainingai/shared/health/hrv-baseline';
import { aboveUsual } from './group-text';
import { COUNTED_READ_DAYS, type CountedRow, type LiftingSession } from './shared-reads';
import { durationText } from './sleep-debt';
import { usableNightsOf, WINDOW_DAYS as SLEEP_DAYS, type WeekNight } from './weekday-weekend';
import { doseVitalsSpec } from '../../health/data/models';

/**
 * Before your records (#4804): each record set in the last 90 days, with what came before it, as a list. A row
 * is one record, so each is n=1 and nothing is averaged or compared. The records are the app's personal
 * records (the read the Record-age Trial uses). For the day a record was set it gives: that night's sleep
 * (Weekday versus weekend's night rules), that morning's HRV against the baseline stored for that night
 * (`hrvBaselineDeviationPct`, the HRV card's own percentage, worded as the other Trials word it), the protein of
 * the day before (a counted day: only a day marked complete has a figure) and the whole days since the last
 * earlier lifting session. A figure that cannot be read for a record says so in its row, never left out; the
 * sleep and food reads reach 56 days, so a record older than that says "not read this far back" for those two.
 */
export const RECORD_DAYS = 90;
/** The HRV read asks for the 90 days and the day before the window, so the oldest record has its night. */
export const HRV_READ_DAYS = RECORD_DAYS + 1;

/** `/api/health/dose-vitals` over the record window: each night's HRV beside the baseline stored for that night. Held in memory, never saved. */
export const hrvNightsSpec = {
  ...doseVitalsSpec,
  query: { days: String(HRV_READ_DAYS) },
  cache: () => false,
};
export type VitalsNight = { date: string; hrvMs?: number | null; hrvBaseline?: number | null };

export type RecordInput = { exerciseId?: string | null; exerciseName: string; estimated1rm: number; achievedAt: string };
/** The reads that went into the list. A read that failed is `null`, and says so in every row instead of reading as "none". */
export type BeforeInputs = {
  nights: readonly WeekNight[] | null;
  counted: readonly CountedRow[] | null;
  vitals: readonly VitalsNight[] | null;
  lifts: readonly Pick<LiftingSession, 'date'>[] | null;
};

/** One figure: a number, or the reason it has none, in words that read the same in the row and for TalkBack. */
export type Figure = { text: string; value: number | null };
export type RecordRow = {
  exerciseId: string | null;
  exerciseName: string;
  oneRmKg: number;
  /** The local day the record was set, `yyyy-MM-dd`. */
  day: string;
  sleep: Figure;
  hrv: Figure;
  protein: Figure;
  sinceSession: Figure;
};

const NOT_READ = 'not read';
const FAR_BACK = 'not read this far back';
const byDate = <T extends { date: string }>(rows: readonly T[]): Map<string, T> => {
  const map = new Map<string, T>();
  for (const row of rows) {
    const date = normalizeDateParamIso(row.date);
    if (date && !map.has(date)) map.set(date, row);
  }
  return map;
};
const figure = (text: string, value: number | null = null): Figure => ({ text, value });

export function beforeRecords(records: readonly RecordInput[], today: string, timezone: string | null | undefined, input: BeforeInputs): RecordRow[] {
  const from = shiftDateStr(today, -RECORD_DAYS);
  const sleepFrom = shiftDateStr(today, -SLEEP_DAYS);
  const foodFrom = shiftDateStr(today, -COUNTED_READ_DAYS);
  const nights = input.nights ? byDate(input.nights) : null;
  const allNights = input.nights ? byDate(usableNightsOf(input.nights)) : null;
  const counted = input.counted ? byDate(input.counted) : null;
  const vitals = input.vitals ? byDate(input.vitals) : null;
  const liftDays = input.lifts ? [...new Set(input.lifts.map((s) => normalizeDateParamIso(s.date)).filter((d): d is string => !!d))].sort() : null;
  const rows: RecordRow[] = [];
  for (const record of records) {
    const at = new Date(record.achievedAt);
    if (Number.isNaN(at.getTime()) || !isEstimatedOneRm(record.estimated1rm)) continue;
    const day = toAestDay(at, timezone ?? undefined);
    if (day < from || day > today) continue;

    let sleep: Figure;
    if (!nights || !allNights) sleep = figure(NOT_READ);
    else if (day < sleepFrom) sleep = figure(FAR_BACK);
    else if (!nights.has(day)) sleep = figure('no sleep recorded');
    else if (!allNights.has(day)) sleep = figure('night not counted (marked partial or still provisional)');
    else {
      const hours = Number(allNights.get(day)!.durationHours);
      sleep = hours > 0 ? figure(durationText(Math.round(hours * 60)), hours) : figure('no sleep recorded');
    }

    let hrv: Figure;
    const night = vitals?.get(day);
    if (!vitals) hrv = figure(NOT_READ);
    else if (!night || !(Number(night.hrvMs) > 0)) hrv = figure('no HRV recorded');
    else if (!(Number(night.hrvBaseline) > 0)) hrv = figure('no usual yet');
    else {
      const pct = hrvBaselineDeviationPct(Number(night.hrvMs), Number(night.hrvBaseline));
      hrv = figure(aboveUsual(pct), pct);
    }

    let protein: Figure;
    const before = shiftDateStr(day, -1);
    const food = counted?.get(before);
    if (!counted) protein = figure(NOT_READ);
    else if (before < foodFrom) protein = figure(FAR_BACK);
    else if (food && food.foodLoggingComplete && typeof food.proteinG === 'number' && Number.isFinite(food.proteinG)) protein = figure(`${formatCount(food.proteinG)} g`, food.proteinG);
    else protein = figure('food log not marked complete');

    let sinceSession: Figure;
    if (!liftDays) sinceSession = figure(NOT_READ);
    else {
      const earlier = liftDays.filter((d) => d < day).pop();
      sinceSession = earlier
        ? figure(sinceText(daysBetweenDateStrs(earlier, day)), daysBetweenDateStrs(earlier, day))
        : figure('no earlier session in the read');
    }
    rows.push({ exerciseId: record.exerciseId ?? null, exerciseName: record.exerciseName, oneRmKg: record.estimated1rm, day, sleep, hrv, protein, sinceSession });
  }
  // Newest first; the same day keeps the records' own order.
  return rows.map((row, i) => ({ row, i })).sort((a, b) => (a.row.day === b.row.day ? a.i - b.i : a.row.day < b.row.day ? 1 : -1)).map((x) => x.row);
}

/** A row's list key: the exercise's id when known (two exercises can share a name), else its name, then the day. */
export const rowKey = (row: Pick<RecordRow, 'exerciseId' | 'exerciseName' | 'day'>) => `${row.exerciseId ?? `name:${row.exerciseName}`}:${row.day}`;

/** "same day" is a second session that day; "1 day", "3 days". */
export const sinceText = (days: number) => (days <= 0 ? 'same day' : days === 1 ? '1 day' : `${formatCount(days)} days`);

/** The four lines of a row, in the order they read. */
export function rowLines(row: RecordRow): string[] {
  return [
    `Sleep that night: ${row.sleep.text}`,
    `HRV that morning: ${row.hrv.text}`,
    `Protein the day before: ${row.protein.text}`,
    `Since your last session: ${row.sinceSession.text}`,
  ];
}

/** One row read whole for TalkBack: the lift, its date and weight, "1 record", then each figure. */
export function rowLabel(row: RecordRow, bestText: string): string {
  return `${row.exerciseName}, ${bestText} on ${formatDateDisplay(row.day, 'short')}, 1 record. ${rowLines(row).join('. ')}.`;
}
