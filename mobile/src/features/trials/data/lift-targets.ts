import { readStored } from './damaged';
import { z } from 'zod';
import { isEstimatedOneRm } from '@trainingai/shared/1rm';
import { daysBetweenDateStrs } from '@trainingai/shared/date-utils';
import { STRENGTH_LIFTS, STRENGTH_STANDARDS, strengthLiftForName, type StrengthLift } from '@trainingai/shared/health/strength-standards';
import { lbsToKg } from '@trainingai/shared/workout/units';
import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';
import { loadLabel } from '../../workouts/logging/preferences.ts';
import { agoText, type LiftBest } from './record-age.ts';
import { parseEntered } from './plates-trial.ts';
import { E1RM_GLOSS } from './terms.ts';

/**
 * Lift targets (#4788). A target is a number the person types (an estimated one-rep max, in kilograms
 * underneath) or "match a friend's best", for one of the five main lifts. The lift is the shared
 * main-lift key (`strengthLiftForName`), never a typed name. The records read carries the exercise's id now,
 * and `strengthLiftForName` maps a name to a lift kind, as `record-age.ts` does; the friend-lifts read still
 * has names only, so the lift kind is the one identity both reads share. There is no date and no
 * forecast. The target is kept on this phone under the account's own key and never sent anywhere; a
 * friend is not told that you set one.
 */
export const LIFT_TARGETS_KEY = 'trials.lift-targets.v1';

export type Target = { kind: 'weight'; kg: number } | { kind: 'friend'; friendId: string; friendName: string };
export type TargetsState = Partial<Record<StrengthLift, Target>>;
export const emptyTargets = (): TargetsState => ({});

const targetSchema = z.union([
  z.object({ kind: z.literal('weight'), kg: z.number().finite().gt(0).max(1000) }),
  z.object({ kind: z.literal('friend'), friendId: z.uuid(), friendName: z.string().trim().min(1).max(80) }),
]);

/** What is on the phone; a damaged entry is dropped alone, so one bad lift never takes the others' targets with it. */
export function parseTargets(raw: string | null): TargetsState {
  if (!raw) return emptyTargets();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return emptyTargets();
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return emptyTargets();
  const out: TargetsState = {};
  for (const lift of STRENGTH_LIFTS) {
    const entry = targetSchema.safeParse((parsed as Record<string, unknown>)[lift]);
    if (entry.success) out[lift] = entry.data;
  }
  return out;
}

/** A storage failure throws: it is not "nothing saved" (#4824). The caller shows it and never writes over the key. */
export async function readTargets(storage: ScopedStorage): Promise<TargetsState> {
  return readStored(storage, LIFT_TARGETS_KEY, parseTargets, undefined, (v) => JSON.stringify(v));
}
export const saveTargets = (storage: ScopedStorage, state: TargetsState) => storage.set(LIFT_TARGETS_KEY, JSON.stringify(state));

export const withTarget = (state: TargetsState, lift: StrengthLift, target: Target): TargetsState => ({ ...state, [lift]: target });
export function withoutTarget(state: TargetsState, lift: StrengthLift): TargetsState {
  const next = { ...state };
  delete next[lift];
  return next;
}

/** A typed target in the lift's unit as kilograms: a number above 0 and up to 1000, else null. */
export function targetKgFromInput(text: string, unit: 'kg' | 'lb'): number | null {
  const value = parseEntered(text);
  if (value === null) return null;
  const kg = unit === 'lb' ? lbsToKg(value) : value;
  return Math.round(kg * 100) / 100;
}

type FriendLift = { exerciseName: string; estimated1rm: number };

/** A friend's best estimate for a main lift: the highest usable one across the names that mean the lift. */
export function friendBestKg(lift: StrengthLift, theirs: readonly FriendLift[] | undefined): number | null {
  let best: number | null = null;
  for (const record of theirs ?? []) {
    if (strengthLiftForName(record.exerciseName) !== lift || !isEstimatedOneRm(record.estimated1rm)) continue;
    if (best === null || record.estimated1rm > best) best = record.estimated1rm;
  }
  return best;
}

export type TargetStatus = 'none' | 'unavailable' | 'no-record' | 'reached' | 'to-go';
export type TargetRow = {
  lift: StrengthLift;
  label: string;
  best: LiftBest | null;
  target: Target | null;
  /** What the target asks for now: the typed figure, or the friend's current best; null when none can be read. */
  targetKg: number | null;
  status: TargetStatus;
  toGoKg: number | null;
};

/**
 * A target counts as reached within this much, below the precision the figures are shown at. A typed
 * target is kept to the gram (#4794): 150 lb typed over a best of 150 lb would otherwise read "0 lb to go".
 */
const REACHED_WITHIN_KG = 0.05;

/**
 * One row per main lift. `friendKg` answers a friend target with that friend's current best (null while it
 * cannot be read: not loaded, not a friend any more, or no such lift). A target is reached at or above it.
 */
export function targetRows(
  bests: readonly LiftBest[],
  targets: TargetsState,
  friendKg: (lift: StrengthLift, target: Extract<Target, { kind: 'friend' }>) => number | null,
): TargetRow[] {
  return STRENGTH_LIFTS.map((lift) => {
    const best = bests.find((b) => b.lift === lift) ?? null;
    const target = targets[lift] ?? null;
    const targetKg = !target ? null : target.kind === 'weight' ? target.kg : friendKg(lift, target);
    const status: TargetStatus = !target
      ? 'none'
      : targetKg === null
        ? 'unavailable'
        : !best
          ? 'no-record'
          : best.oneRmKg >= targetKg - REACHED_WITHIN_KG
            ? 'reached'
            : 'to-go';
    return {
      lift,
      label: STRENGTH_STANDARDS[lift].label,
      best,
      target,
      targetKg,
      status,
      toGoKg: status === 'to-go' && best && targetKg !== null ? targetKg - best.oneRmKg : null,
    };
  });
}

/** What the target is, in words: "Target 150 kg", "Matching Sam’s squat: 160 kg". */
export function targetCaption(row: TargetRow, unit: 'kg' | 'lb', reading = false): string | null {
  const { target, targetKg } = row;
  if (!target) return null;
  if (target.kind === 'weight') return `Target ${loadLabel(target.kg, unit)}`;
  return targetKg === null
    ? `Matching ${target.friendName}’s ${row.label.toLowerCase()}: ${reading ? 'reading their number' : 'their number could not be read'}`
    : `Matching ${target.friendName}’s ${row.label.toLowerCase()}: ${loadLabel(targetKg, unit)}`;
}

/** "Squat: 142 of 150 kg, 8 kg to go, last record 12 days ago", and the same read whole for TalkBack. */
export function progressLine(row: TargetRow, unit: 'kg' | 'lb', today: string, reading = false) {
  const { best, targetKg } = row;
  const record = best ? `last record ${agoText(Math.max(0, daysBetweenDateStrs(best.day, today)))}` : null;
  if (row.status === 'none') {
    const text = best ? `${row.label}: ${loadLabel(best.oneRmKg, unit)} now, no target set` : `${row.label}: no record yet, no target set`;
    return { text, label: text };
  }
  if (row.status === 'unavailable') {
    const text = reading
      ? `${row.label}: reading the friend’s number`
      : `${row.label}: the friend’s number could not be read, so there is no gap to show`;
    return { text, label: text };
  }
  if (row.status === 'no-record' || !best || targetKg === null) {
    const text = `${row.label}: no record yet, target ${loadLabel(targetKg ?? 0, unit)}`;
    return { text, label: text };
  }
  const head = `${row.label}: ${stripUnit(loadLabel(best.oneRmKg, unit))} of ${loadLabel(targetKg, unit)}`;
  const headLabel = `${row.label}: ${loadLabel(best.oneRmKg, unit)} of target ${loadLabel(targetKg, unit)}`;
  if (row.status === 'reached') return { text: `${head}, Reached, ${record}`, label: `${headLabel}, reached, ${record}` };
  const gap = loadLabel(row.toGoKg ?? 0, unit);
  return { text: `${head}, ${gap} to go, ${record}`, label: `${headLabel}, ${gap} to go, ${record}` };
}

const stripUnit = (text: string) => text.replace(/ (kg|lb)$/, '');

export const TARGETS_LOCAL_NOTE =
  'Your targets are kept on this phone only. They are not sent anywhere, a friend is never told you set one, and they are lost if the app is reinstalled. Turning this Trial off keeps them.';
export const TARGETS_NOTE =
  `The figure is your best estimated one-rep max for the lift, from your personal records. A target is reached at or above it. There is no date and no forecast, and nothing in your plan or scores changes. ${E1RM_GLOSS}`;
