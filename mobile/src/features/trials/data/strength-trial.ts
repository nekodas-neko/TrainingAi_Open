import { readStored, removeWithCopies } from './damaged';
import { shiftDateStr, toAestDay } from '@trainingai/shared/date-utils';
import { registerAccountCache } from '../../../core/account-caches.ts';
import { isEstimatedOneRm } from '@trainingai/shared/1rm';
import {
  STRENGTH_STANDARDS,
  strengthLevel,
  strengthLiftForName,
  type StandardsSex,
  type StrengthLevelResult,
  type StrengthLift,
} from '@trainingai/shared/health/strength-standards';
import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';

/** How far back a record counts: the last 12 months, as the year review's window (365 days back from today). */
export const LEVEL_WINDOW_DAYS = 365;

export const LEVELS_BASIS =
  'Levels compare your best estimated one-rep max from the last 12 months with your body weight, using the published Strength Level standards for men or women. A comparison, not a score: nothing in the app reads it.';

export type RecordRow = { exerciseName: string; estimated1rm: number; achievedAt: string };

export type LiftRow = {
  lift: StrengthLift;
  label: string;
  /** The exercise the best one-rep max (kg) came from. */
  exerciseName: string;
  oneRmKg: number;
  result: StrengthLevelResult;
};

/**
 * The main lifts the person has an estimated one-rep max for in the last 12 months, each with its level.
 * `records` are the app's own personal records (best estimate per exercise, with its date); a lift's best
 * is the highest of those that name it. A lift with no published standard, or with no record in the
 * window, is not a row. The window starts at the local midnight of the day 365 days before today.
 */
export function liftRows(
  records: readonly RecordRow[],
  sex: StandardsSex,
  bodyweightKg: number,
  today: string,
  timezone: string | null | undefined,
): LiftRow[] {
  const since = shiftDateStr(today, -LEVEL_WINDOW_DAYS);
  const best = new Map<StrengthLift, { exerciseName: string; oneRmKg: number }>();
  for (const record of records) {
    const lift = strengthLiftForName(record.exerciseName);
    if (!lift || !isEstimatedOneRm(record.estimated1rm)) continue;
    const achieved = new Date(record.achievedAt);
    if (Number.isNaN(achieved.getTime())) continue;
    const day = toAestDay(achieved, timezone ?? undefined);
    if (day < since || day > today) continue;
    const held = best.get(lift);
    if (!held || record.estimated1rm > held.oneRmKg) best.set(lift, { exerciseName: record.exerciseName, oneRmKg: record.estimated1rm });
  }
  const rows: LiftRow[] = [];
  for (const lift of Object.keys(STRENGTH_STANDARDS) as StrengthLift[]) {
    const held = best.get(lift);
    if (!held) continue;
    const result = strengthLevel(lift, sex, held.oneRmKg, bodyweightKg);
    if (result) rows.push({ lift, label: STRENGTH_STANDARDS[lift].label, ...held, result });
  }
  return rows;
}

/** "Intermediate", or "Below Beginner" while under the first multiple. */
export const levelText = (result: StrengthLevelResult) => result.level ?? 'Below Beginner';

/** "1.40× body weight", two decimals. */
export const ratioText = (ratio: number) => `${(Math.round(ratio * 100) / 100).toFixed(2)}× body weight`;

/**
 * The answer to "which table should compare you?", kept on the phone under the account's own key and
 * never sent to the server. Only 'male' or 'female' is ever kept.
 */
export const STRENGTH_SEX_KEY = 'trials.strength-sex.v1';

/** A storage failure throws: it is not "nothing saved" (#4824). The caller shows it and never writes over the key. */
export async function readSexAnswer(storage: ScopedStorage): Promise<StandardsSex | null> {
  // Plain text: anything but the two answers is damaged, kept, and never replaced (#4828).
  return readStored(
    storage,
    STRENGTH_SEX_KEY,
    (value) => (value === 'male' || value === 'female' ? value : null),
    (value) => value === 'male' || value === 'female',
    (value) => value ?? '',
  );
}

export async function clearSexAnswer(storage: ScopedStorage) {
  await removeWithCopies(storage, STRENGTH_SEX_KEY);
}

// The answer last read or given for each account in this run, so a repeat visit never waits on storage.
// `null` is "read, and none given"; no entry is "not read yet".
const heldAnswers = new Map<string, StandardsSex | null>();
export const heldSexAnswer = (accountKey: string | null): StandardsSex | null | undefined =>
  accountKey ? heldAnswers.get(accountKey) : undefined;
export const holdSexAnswer = (accountKey: string | null, sex: StandardsSex | null) => {
  if (accountKey) heldAnswers.set(accountKey, sex);
};
export const clearHeldSexAnswers = registerAccountCache(() => heldAnswers.clear());

export async function saveSexAnswer(storage: ScopedStorage, sex: StandardsSex) {
  await storage.set(STRENGTH_SEX_KEY, sex);
}
