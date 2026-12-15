import { formatDateDisplay, shiftDateStr } from '@trainingai/shared/date-utils';
import { formatCount, formatVolumeKg } from '@trainingai/shared/format/number';
import { plural } from '@trainingai/shared/format/plural';
import { kgToLbs } from '@trainingai/shared/workout/units';
import { RECENT_DAYS, dayOf, type HistoryEntry } from './rep-records';

/**
 * Volume records (#4762): for a main lift, its best single set (weight times reps), its best session by total
 * volume and the most reps in one set, each with its date, and the last 30 days marked. It reads the lift history
 * Rep-range records reads. A session's volume is the number the server stored when it priced the lift
 * (`exercise_logs.volume`, from `workout/exercise-volume.ts`), shown as it is and never worked out again, so a
 * bodyweight lift reads the same here as everywhere else. A single set has no stored volume, so its figure is
 * the plain weight times reps. A deload session is left out, as in Rep-range records, and so is a set with no
 * weight. Ties go to the earlier day. It compares nothing and advises nothing.
 */
export type VolumeRecord = {
  /** Weight of the set in kilograms; null for a session record, which has no single set. */
  weightKg: number | null;
  reps: number | null;
  /** The figure the record is ranked on, in kilograms: set weight times reps, or the session's stored volume. */
  volumeKg: number;
  /** The local day it was set, `yyyy-MM-dd`. */
  day: string;
  /** True when that was in the last 30 days, today included. */
  recent: boolean;
};

export type VolumeRecords = {
  /** Sessions read: the live, non-deload sessions with a readable date. */
  sessions: number;
  bestSet: VolumeRecord | null;
  bestSession: VolumeRecord | null;
  mostReps: VolumeRecord | null;
};

const positive = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;

export function volumeRecords(entries: readonly HistoryEntry[], today: string): VolumeRecords {
  const recentFrom = shiftDateStr(today, -(RECENT_DAYS - 1));
  const make = (weightKg: number | null, reps: number | null, volumeKg: number, day: string): VolumeRecord => ({
    weightKg,
    reps,
    volumeKg,
    day,
    recent: day >= recentFrom,
  });
  const out: VolumeRecords = { sessions: 0, bestSet: null, bestSession: null, mostReps: null };
  for (const entry of entries) {
    if (entry.isDeload) continue;
    const day = dayOf(entry.date);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > today) continue;
    out.sessions += 1;
    if (positive(entry.volume)) {
      const held = out.bestSession;
      if (!held || entry.volume > held.volumeKg || (entry.volume === held.volumeKg && day < held.day)) {
        out.bestSession = make(null, null, entry.volume, day);
      }
    }
    entry.weightKg.forEach((weight, index) => {
      const reps = entry.reps[index];
      if (!positive(weight) || !Number.isInteger(reps) || reps < 1) return;
      const volume = weight * reps;
      const set = out.bestSet;
      if (!set || volume > set.volumeKg || (volume === set.volumeKg && day < set.day)) out.bestSet = make(weight, reps, volume, day);
      const most = out.mostReps;
      if (
        !most ||
        reps > most.reps! ||
        (reps === most.reps && (weight > most.weightKg! || (weight === most.weightKg && day < most.day)))
      ) {
        out.mostReps = make(weight, reps, volume, day);
      }
    });
  }
  return out;
}

export const hasRecords = (r: VolumeRecords) => r.bestSet !== null || r.bestSession !== null || r.mostReps !== null;

/** How a weight and a volume are worded in the person's unit; the screen passes the app's own formatters. */
export type Words = { load: (kg: number) => string; volume: (kg: number) => string };

export type RecordRow = { key: 'set' | 'session' | 'reps'; label: string; text: string; spoken: string };

const when = (r: VolumeRecord) => `${formatDateDisplay(r.day, 'short')}${r.recent ? ' · new' : ''}`;
const whenSpoken = (r: VolumeRecord) => `on ${formatDateDisplay(r.day, 'short')}${r.recent ? `, within the last ${RECENT_DAYS} days` : ''}`;
const repsText = (n: number) => plural(n, 'rep', 'reps');

/** The rows of one lift, each as it shows and as TalkBack reads it; a record the lift has none of says so. */
export function recordRows(label: string, r: VolumeRecords, w: Words): RecordRow[] {
  const none = (key: RecordRow['key'], name: string): RecordRow => ({ key, label: name, text: '—', spoken: `${label}, ${name.toLowerCase()}: none yet` });
  const set: RecordRow = r.bestSet
    ? {
        key: 'set',
        label: 'Best set',
        text: `${w.load(r.bestSet.weightKg!)} × ${r.bestSet.reps} = ${w.volume(r.bestSet.volumeKg)} · ${when(r.bestSet)}`,
        spoken: `${label}, best set: ${w.load(r.bestSet.weightKg!)} for ${repsText(r.bestSet.reps!)}, ${w.volume(r.bestSet.volumeKg)}, ${whenSpoken(r.bestSet)}`,
      }
    : none('set', 'Best set');
  const session: RecordRow = r.bestSession
    ? {
        key: 'session',
        label: 'Best session',
        text: `${w.volume(r.bestSession.volumeKg)} · ${when(r.bestSession)}`,
        spoken: `${label}, best session by total volume: ${w.volume(r.bestSession.volumeKg)}, ${whenSpoken(r.bestSession)}`,
      }
    : none('session', 'Best session');
  const reps: RecordRow = r.mostReps
    ? {
        key: 'reps',
        label: 'Most reps in a set',
        text: `${repsText(r.mostReps.reps!)} at ${w.load(r.mostReps.weightKg!)} · ${when(r.mostReps)}`,
        spoken: `${label}, most reps in one set: ${repsText(r.mostReps.reps!)} at ${w.load(r.mostReps.weightKg!)}, ${whenSpoken(r.mostReps)}`,
      }
    : none('reps', 'Most reps in a set');
  return [set, session, reps];
}

/** "3 of 3 records were set in the last 30 days." and the count of sessions behind them. */
export function countLine(r: VolumeRecords): string {
  const set = [r.bestSet, r.bestSession, r.mostReps].filter((x): x is VolumeRecord => x !== null);
  const recent = set.filter((x) => x.recent).length;
  const from = `from ${plural(r.sessions, 'session', 'sessions')}`;
  return set.length === 0 ? `No record yet, ${from}.` : `${recent} of ${set.length} ${set.length === 1 ? 'record was' : 'records were'} set in the last ${RECENT_DAYS} days, ${from}.`;
}

/** A volume in the person's unit: kilograms as the app writes them (`formatVolumeKg`), or pounds, both whole numbers. */
export const volumeText = (kg: number, unit: 'kg' | 'lb'): string => (unit === 'lb' ? `${formatCount(kgToLbs(kg))} lb` : formatVolumeKg(kg));
