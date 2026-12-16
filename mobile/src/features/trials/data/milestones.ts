import { readStored } from './damaged';
import { z } from 'zod';
import { daysBetweenDateStrs } from '@trainingai/shared/date-utils';
import { formatCount, formatLifetimeVolume } from '@trainingai/shared/format/number';
import { plural } from '@trainingai/shared/format/plural';
import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';

/**
 * Friends' next milestones (#4795): for each friend and for you, the next round number in lifetime
 * sessions or lifetime weight lifted, and how far off. The two figures are the ones the friends
 * leaderboard already shows every friend (`allTimeSessions`, `allTimeVolumeKg`); no new field is read.
 */
export type MilestoneMeasure = 'sessions' | 'volume';

/** The round numbers, in sessions and in tonnes lifted. Past the last of these, every 500. */
const STEPS = [100, 250, 500, 1000] as const;
const EVERY = 500;

/** The highest round number reached (0 below the first), and the next one above `value`. */
export function stepsAround(value: number): { previous: number; next: number } {
  const v = Number.isFinite(value) && value > 0 ? value : 0;
  const top = STEPS[STEPS.length - 1];
  if (v >= top) {
    const previous = top + Math.floor((v - top) / EVERY) * EVERY;
    return { previous, next: previous + EVERY };
  }
  const previous = [...STEPS].reverse().find((step) => step <= v) ?? 0;
  const next = STEPS.find((step) => step > v) ?? top;
  return { previous, next };
}

/** The measure's own unit for the step logic: sessions as they are, weight lifted in tonnes. */
const unitValue = (measure: MilestoneMeasure, raw: number) => (measure === 'volume' ? raw / 1000 : raw);

export type Progress = {
  measure: MilestoneMeasure;
  /** The next round number, in sessions or tonnes. */
  next: number;
  /** How far off, in sessions or in kilograms. */
  away: number;
  /** The share of the stretch from the last round number to this one still to go, 0 to 1. */
  remaining: number;
};

export function progressFor(measure: MilestoneMeasure, raw: number): Progress {
  const value = unitValue(measure, raw);
  const { previous, next } = stepsAround(value);
  const awayUnits = next - Math.max(value, 0);
  return {
    measure,
    next,
    away: measure === 'volume' ? awayUnits * 1000 : awayUnits,
    remaining: Math.min(1, Math.max(0, awayUnits / (next - previous))),
  };
}

export type BoardEntry = {
  userId: string;
  displayName: string;
  isSelf: boolean;
  allTimeSessions: number;
  allTimeVolumeKg: number;
};

export type MilestoneRow = {
  userId: string;
  name: string;
  isSelf: boolean;
  sessions: Progress;
  volume: Progress;
  /** Whichever of the two is nearer its next round number. */
  closest: Progress;
};

/** Everyone on the leaderboard (you included), the person nearest a round number first. */
export function milestoneRows(entries: readonly BoardEntry[]): MilestoneRow[] {
  const rows = entries.map((entry): MilestoneRow => {
    const sessions = progressFor('sessions', entry.allTimeSessions);
    const volume = progressFor('volume', entry.allTimeVolumeKg);
    return {
      userId: entry.userId,
      name: entry.isSelf ? 'You' : entry.displayName.trim() || 'A friend',
      isSelf: entry.isSelf,
      sessions,
      volume,
      closest: volume.remaining < sessions.remaining ? volume : sessions,
    };
  });
  rows.sort((a, b) => a.closest.remaining - b.closest.remaining || a.name.localeCompare(b.name) || a.userId.localeCompare(b.userId));
  return rows;
}

/** "250 workouts", "500 t". */
export const targetText = (p: Progress) =>
  p.measure === 'sessions' ? plural(p.next, 'workout', 'workouts') : `${formatCount(p.next)} t`;

/** "4 workouts to 250", "1.2 t to 500 t". */
export function awayText(p: Progress): string {
  if (p.measure === 'sessions') return `${plural(Math.ceil(p.away), 'workout', 'workouts')} to ${formatCount(p.next)}`;
  // A whole gap reads "100 t", not "100.0 t".
  return `${formatLifetimeVolume(p.away).replace(/\.0( k?t)$/, '$1')} to ${formatCount(p.next)} t`;
}

/** "Sam: 4 workouts to 250." */
export const milestoneLine = (row: MilestoneRow) => `${row.name}: ${awayText(row.closest)}`;

/** What TalkBack reads for the row: both figures, each with its label. */
export const milestoneSpoken = (row: MilestoneRow) =>
  `${row.name}. Lifetime workouts: ${awayText(row.sessions)}. Lifetime weight lifted: ${awayText(row.volume)}.`;

// ---- what was last seen, so a milestone passed since can be shown for 7 days -------------------------------

export const MILESTONES_SEEN_KEY = 'trials.friends-milestones-seen.v1';
export const PASSED_DAYS = 7;

const passedSchema = z.object({
  userId: z.string(),
  measure: z.enum(['sessions', 'volume']),
  step: z.number().positive(),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});
export type Passed = z.infer<typeof passedSchema>;
const seenSchema = z.object({
  totals: z.record(z.string(), z.object({ sessions: z.number().nonnegative(), kg: z.number().nonnegative() })),
  passed: z.array(passedSchema),
  /** The day the totals were last seen; a pass is recorded only when that was within the last 7 days. */
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});
export type Seen = z.infer<typeof seenSchema>;
export const emptySeen = (): Seen => ({ totals: {}, passed: [] });

/** Anything unreadable is "nothing seen yet": a damaged entry shows no milestone as passed. */
export function parseSeen(raw: string | null): Seen {
  if (!raw) return emptySeen();
  try {
    const parsed = seenSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : emptySeen();
  } catch {
    return emptySeen();
  }
}
/** A storage failure throws: it is not "nothing saved" (#4824). The caller shows it and never writes over the key. */
export async function readSeen(storage: ScopedStorage): Promise<Seen> {
  return readStored(storage, MILESTONES_SEEN_KEY, parseSeen, undefined, (v) => JSON.stringify(v));
}
export const saveSeen = (storage: ScopedStorage, seen: Seen) => storage.set(MILESTONES_SEEN_KEY, JSON.stringify(seen));

/** The highest round number at or below the value, or 0. */
const reached = (measure: MilestoneMeasure, raw: number) => stepsAround(unitValue(measure, raw)).previous;

/**
 * What the phone now remembers: the totals of the people on the board today (anyone no longer on it is
 * forgotten), and a milestone whose number the total has crossed since last seen. The first look has
 * nothing to compare with, so it records no pass. A pass is kept for 7 local days.
 */
export function advanceSeen(previous: Seen, entries: readonly BoardEntry[], today: string): Seen {
  const passed = previous.passed.filter((p) => {
    const age = daysBetweenDateStrs(p.day, today);
    return age >= 0 && age < PASSED_DAYS;
  });
  const totals: Seen['totals'] = {};
  // Totals seen more than a week ago cannot date a pass: it may have happened any time since (#4798).
  const gap = previous.day === undefined ? -1 : daysBetweenDateStrs(previous.day, today);
  const recent = gap >= 0 && gap < PASSED_DAYS;
  for (const entry of entries) {
    totals[entry.userId] = { sessions: entry.allTimeSessions, kg: entry.allTimeVolumeKg };
    const before = previous.totals[entry.userId];
    if (!before || !recent) continue;
    for (const [measure, was, now] of [
      ['sessions', before.sessions, entry.allTimeSessions],
      ['volume', before.kg, entry.allTimeVolumeKg],
    ] as const) {
      const step = reached(measure, now);
      if (step > 0 && step > reached(measure, was) && !passed.some((p) => p.userId === entry.userId && p.measure === measure && p.step === step)) {
        passed.push({ userId: entry.userId, measure, step, day: today });
      }
    }
  }
  return { totals, passed, day: today };
}

export const sameSeen = (a: Seen, b: Seen) => JSON.stringify(a) === JSON.stringify(b);

const whenText = (days: number) => (days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`);

/** "Sam passed 250 workouts, 2 days ago", newest first, for people still on the board. */
export function passedLines(seen: Seen, entries: readonly BoardEntry[], today: string): { key: string; text: string }[] {
  const names = new Map(entries.map((entry) => [entry.userId, entry.isSelf ? 'You' : entry.displayName.trim() || 'A friend']));
  return seen.passed
    .filter((p) => names.has(p.userId))
    .sort((a, b) => b.day.localeCompare(a.day) || b.step - a.step)
    .map((p) => {
      const what = p.measure === 'sessions' ? plural(p.step, 'workout', 'workouts') : `${formatCount(p.step)} t lifted`;
      return {
        key: `${p.userId}:${p.measure}:${p.step}`,
        text: `${names.get(p.userId)} passed ${what}, ${whenText(daysBetweenDateStrs(p.day, today))}`,
      };
    });
}
