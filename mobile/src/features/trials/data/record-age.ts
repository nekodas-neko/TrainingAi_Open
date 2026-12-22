import { isEstimatedOneRm } from '@trainingai/shared/1rm';
import { daysBetweenDateStrs, formatDateDisplay, toAestDay } from '@trainingai/shared/date-utils';
import {
  STRENGTH_STANDARDS,
  strengthLiftForName,
  STRENGTH_LIFTS,
  type StrengthLift,
} from '@trainingai/shared/health/strength-standards';

export type RecordRow = { exerciseId?: string | null; exerciseName: string; estimated1rm: number; achievedAt: string };

export type LiftBest = {
  lift: StrengthLift;
  label: string;
  /** The exercise the best estimate came from: its id when the server sent one, and its name as the label. */
  exerciseId: string | null;
  exerciseName: string;
  oneRmKg: number;
  /** The local day of the best, `yyyy-MM-dd`. */
  day: string;
};

/**
 * Each main lift's best estimated one-rep max, from the app's own personal records (the best estimate
 * per exercise, with its date): the highest of the records that name the lift, and the earlier day when
 * two tie. No time window. A record is mapped to a lift through its name (`strengthLiftForName` maps a
 * name to a lift kind, not a record to its exercise); which exercise it came from is carried as its id. A record with no estimate or an unreadable date is left out.
 */
export function liftBests(records: readonly RecordRow[], timezone: string | null | undefined): LiftBest[] {
  const best = new Map<StrengthLift, LiftBest>();
  for (const record of records) {
    const lift = strengthLiftForName(record.exerciseName);
    if (!lift || !isEstimatedOneRm(record.estimated1rm)) continue;
    const at = new Date(record.achievedAt);
    if (Number.isNaN(at.getTime())) continue;
    const day = toAestDay(at, timezone ?? undefined);
    const held = best.get(lift);
    if (!held || record.estimated1rm > held.oneRmKg || (record.estimated1rm === held.oneRmKg && day < held.day)) {
      best.set(lift, { lift, label: STRENGTH_STANDARDS[lift].label, exerciseId: record.exerciseId ?? null, exerciseName: record.exerciseName, oneRmKg: record.estimated1rm, day });
    }
  }
  return STRENGTH_LIFTS.flatMap((lift) => best.get(lift) ?? []);
}

export type AgeRow = LiftBest & { days: number };

/**
 * The main lifts sorted by how long since their best, longest first. Elapsed time is whole local days
 * from the day of the best to `today` (never below 0); a lift that ties keeps the lift order.
 */
export function ageRows(bests: readonly LiftBest[], today: string): AgeRow[] {
  return bests
    .map((best) => ({ ...best, days: Math.max(0, daysBetweenDateStrs(best.day, today)) }))
    .sort((a, b) => b.days - a.days);
}

/** "today", "1 day ago", "40 days ago". */
export function agoText(days: number): string {
  if (days <= 0) return 'today';
  return days === 1 ? '1 day ago' : `${days} days ago`;
}

/** One lift read whole for TalkBack: "Squat: best 100 kg on 3 Nov, 40 days ago". */
export function ageLabel(row: AgeRow, bestText: string): string {
  return `${row.label}: best ${bestText} on ${formatDateDisplay(row.day, 'short')}, ${agoText(row.days)}`;
}
