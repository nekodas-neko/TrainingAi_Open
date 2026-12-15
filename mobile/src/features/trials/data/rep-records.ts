import { daysBetweenDateStrs, formatDateDisplay, shiftDateStr } from '@trainingai/shared/date-utils';

/** The ladder runs from 1 rep to this many. */
export const LADDER_MAX_REPS = 12;
/** A rung is "new" when it was set in the last this-many days, today included. */
export const RECENT_DAYS = 30;
/** How many sessions of a lift the route sends back; a heavier set older than these does not show. */
export const HISTORY_SESSIONS = 20;

export type HistoryEntry = {
  date: string;
  sets: number;
  weightKg: readonly number[];
  reps: readonly number[];
  isDeload: boolean;
  /** The session total the server stored for this exercise (`exercise_logs.volume`), when it has one. */
  volume?: number | null;
};

export type Rung = {
  reps: number;
  /** The heaviest load lifted for exactly this many reps, or null when none was. */
  weightKg: number | null;
  /** The local day it was first lifted, `yyyy-MM-dd`. */
  day: string | null;
  /** True when that was in the last 30 days. */
  recent: boolean;
};

export const dayOf = (date: string) => date.slice(0, 10).replace(/\//g, '-');

/**
 * The heaviest weight at 1, 2 ... 12 reps from a lift's logged sessions. The route lists live sets only
 * (a deleted set or session is not sent, and a warm-up is not a logged set); a deload session is left
 * out here, as the one-rep-max trend leaves it. A set with no weight above zero or a rep count outside
 * 1 to 12 is no rung. When one weight was lifted on several days the first day holds the rung.
 */
export function repLadder(entries: readonly HistoryEntry[], today: string): Rung[] {
  const recentFrom = shiftDateStr(today, -(RECENT_DAYS - 1));
  const rungs: Rung[] = Array.from({ length: LADDER_MAX_REPS }, (_, i) => ({ reps: i + 1, weightKg: null, day: null, recent: false }));
  for (const entry of entries) {
    if (entry.isDeload) continue;
    const day = dayOf(entry.date);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > today) continue;
    entry.weightKg.forEach((weight, index) => {
      const reps = entry.reps[index];
      if (!Number.isFinite(weight) || weight <= 0 || !Number.isInteger(reps) || reps < 1 || reps > LADDER_MAX_REPS) return;
      const rung = rungs[reps - 1];
      if (rung.weightKg === null || weight > rung.weightKg || (weight === rung.weightKg && day < (rung.day ?? day))) {
        rung.weightKg = weight;
        rung.day = day;
      }
    });
  }
  for (const rung of rungs) rung.recent = rung.day !== null && rung.day >= recentFrom;
  return rungs;
}

/** The rungs that hold a set. */
export const filledRungs = (rungs: readonly Rung[]) => rungs.filter((rung) => rung.weightKg !== null);

/** How many rungs were set in the last 30 days. */
export const recentCount = (rungs: readonly Rung[]) => rungs.filter((rung) => rung.recent).length;

/** One rung read whole for TalkBack: "5 reps: 80 kg on 3 Nov, within the last 30 days". */
export function rungLabel(rung: Rung, weightText: string | null): string {
  const reps = `${rung.reps} ${rung.reps === 1 ? 'rep' : 'reps'}`;
  if (rung.weightKg === null || rung.day === null || !weightText) return `${reps}: no set yet`;
  return `${reps}: ${weightText} on ${formatDateDisplay(rung.day, 'short')}${rung.recent ? ', within the last 30 days' : ''}`;
}

/** Whole local days since a rung was set. */
export const rungAgeDays = (rung: Rung, today: string) => (rung.day ? Math.max(0, daysBetweenDateStrs(rung.day, today)) : null);
