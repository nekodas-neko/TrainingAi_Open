import { formatDateDisplay } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { median } from '@trainingai/shared/stats';
import { mroundStep, weightStepFor } from '@trainingai/shared/workout/load-rounding';
import { dayOf, type HistoryEntry } from './rep-records';

/**
 * Reps lost across sets (#4782): for one main lift, per session, the reps of each working set at the session's
 * heaviest weight, and how many reps were lost from the first of those sets to the last. It is a rough proxy
 * for fatigue inside a session, not a measurement of it, and it advises nothing.
 *
 * The working-set rule, in one place:
 * - The lift history lists live sets in set order and carries no warm-up flag (a warm-up is not a logged set),
 *   so the rule is made of weights alone.
 * - The session's heaviest weight is the top. A set counts as a working set when its weight rounds to the same
 *   plate step as the top (`mroundStep` at the barbell step, 2.5 kg, the rounding the app prescribes loads with),
 *   so 100 and 100.4 are one weight and 100 and 102.5 are two.
 * - Lighter sets, warm-ups before the top and back-off sets after it, are left out. A set with no weight above
 *   zero or no whole rep count is not a set.
 * - With one working set there is nothing to compare: the session reads "one set" and has no loss.
 * - Reps lost is the first working set's reps minus the last one's. A negative number means reps went up.
 * - A deload session is left out, as in Rep-range records, and so is a future-dated one.
 */
export const SESSIONS_READ = 12;
/** The median and range are withheld under this many sessions with two or more working sets. */
export const MIN_COMPARED_SESSIONS = 3;
/** The main lifts are barbell lifts, so working sets group at the barbell step. */
export const GROUP_STEP_KG = weightStepFor(['barbell']);

export type RepsLostSession = {
  /**
   * A key no other session of the list shares. The history read carries no session id, so it is the day, the top
   * weight and, when two sessions match on both, their order in the read (#4784).
   */
  key: string;
  /** The local day, `yyyy-MM-dd`. */
  day: string;
  /** The session's heaviest weight in kilograms. */
  topKg: number;
  /** The reps of each working set, in set order. */
  reps: number[];
  /** First set's reps minus last set's; null with one working set. */
  lost: number | null;
};

const validSet = (weight: number, reps: number) => Number.isFinite(weight) && weight > 0 && Number.isInteger(reps) && reps >= 1;

/** One session's working sets and its loss, or null when it has no usable set. */
export function workingSets(entry: Pick<HistoryEntry, 'weightKg' | 'reps'>): { topKg: number; reps: number[] } | null {
  const count = Math.min(entry.weightKg.length, entry.reps.length);
  const sets: { weight: number; reps: number }[] = [];
  for (let i = 0; i < count; i += 1) {
    if (validSet(entry.weightKg[i], entry.reps[i])) sets.push({ weight: entry.weightKg[i], reps: entry.reps[i] });
  }
  if (sets.length === 0) return null;
  const topKg = Math.max(...sets.map((set) => set.weight));
  const topBucket = mroundStep(topKg, GROUP_STEP_KG);
  const reps = sets.filter((set) => mroundStep(set.weight, GROUP_STEP_KG) === topBucket).map((set) => set.reps);
  return { topKg, reps };
}

/** The last 12 live, non-deload sessions with a usable set, newest first. */
export function repsLostSessions(entries: readonly HistoryEntry[], today: string): RepsLostSession[] {
  const out: RepsLostSession[] = [];
  for (const entry of entries) {
    if (entry.isDeload) continue;
    const day = dayOf(entry.date);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > today) continue;
    const sets = workingSets(entry);
    if (!sets) continue;
    out.push({ key: '', day, topKg: sets.topKg, reps: sets.reps, lost: sets.reps.length >= 2 ? sets.reps[0] - sets.reps[sets.reps.length - 1] : null });
  }
  out.sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
  const seen = new Map<string, number>();
  return out.slice(0, SESSIONS_READ).map((session) => {
    const base = `${session.day}:${session.topKg}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return { ...session, key: `${base}:${n}` };
  });
}

export type RepsLostSummary = {
  /** Sessions read. */
  sessions: number;
  /** Sessions with two or more working sets, which have a loss. */
  compared: number;
  /** Null under `MIN_COMPARED_SESSIONS`. */
  median: number | null;
  min: number | null;
  max: number | null;
};

export function summarise(sessions: readonly RepsLostSession[]): RepsLostSummary {
  const lost = sessions.map((s) => s.lost).filter((n): n is number => n !== null);
  const enough = lost.length >= MIN_COMPARED_SESSIONS;
  return {
    sessions: sessions.length,
    compared: lost.length,
    median: enough ? median(lost) : null,
    min: enough ? Math.min(...lost) : null,
    max: enough ? Math.max(...lost) : null,
  };
}

const repsText = (n: number) => plural(Math.abs(n), 'rep', 'reps');

/** "3 reps lost", "no reps lost", "2 reps gained". */
export function lostText(lost: number): string {
  if (lost === 0) return 'no reps lost';
  return lost > 0 ? `${repsText(lost)} lost` : `${repsText(lost)} gained`;
}

/** The median as a figure: whole or a half, "2.5 reps". */
export const medianText = (value: number) => (value === 0 ? 'no reps' : `${Number.isInteger(value) ? value : value.toFixed(1)} ${Math.abs(value) === 1 ? 'rep' : 'reps'}`);

export function summaryLine(s: RepsLostSummary): string {
  const from = `from ${plural(s.sessions, 'session', 'sessions')}`;
  if (s.sessions === 0) return 'No session to read yet.';
  if (s.median === null) {
    return `Needs ${MIN_COMPARED_SESSIONS} sessions with two or more sets at the top weight; ${s.compared} so far, ${from}.`;
  }
  const signed = (n: number) => (n > 0 ? `${n} lost` : n === 0 ? 'none lost' : `${-n} gained`);
  const mid = s.median > 0 ? `${medianText(s.median)} lost` : s.median === 0 ? 'no reps lost' : `${medianText(-s.median)} gained`;
  return `Median ${mid}, range ${signed(s.min!)} to ${signed(s.max!)}, across ${s.compared} sessions with two or more sets, ${from}.`;
}

/** One session as it shows: "10 Dec · 100 kg: 5, 5, 4, 3 · 2 reps lost". */
export function sessionRow(s: RepsLostSession, weightText: string): { text: string; spoken: string } {
  const setsText = s.reps.join(', ');
  const verdict = s.lost === null ? 'one set' : lostText(s.lost);
  const date = formatDateDisplay(s.day, 'short');
  return {
    text: `${weightText}: ${setsText} · ${verdict}`,
    spoken: `${date}, ${weightText}, ${plural(s.reps.length, 'set', 'sets')} of ${s.reps.map((n) => plural(n, 'rep', 'reps')).join(', ')}, ${verdict}`,
  };
}

/** The figure line read whole for TalkBack, with its label and count. */
export const summarySpoken = (label: string, s: RepsLostSummary) => `${label}, reps lost from first set to last: ${summaryLine(s)}`;

export const REPS_LOST_BASIS =
  `The sets at each session’s heaviest weight, grouped to the nearest 2.5 kg plate step; lighter warm-up and back-off sets are left out. Reps lost is the first of those sets minus the last. A rough proxy for fatigue within a session, not a measurement. From the latest ${SESSIONS_READ} sessions of the lift; deload sessions are left out. Nothing in the app reads it.`;
