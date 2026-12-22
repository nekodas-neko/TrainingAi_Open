import { readStored, removeWithCopies } from './damaged';
import { z } from 'zod';
import { notEnough } from './not-enough';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { isPartialNight } from '@trainingai/shared/health/partial-night';
import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';

/** The need the person can type: 4 to 12 hours, in minutes. */
export const NEED_MIN_MINUTES = 4 * 60;
export const NEED_MAX_MINUTES = 12 * 60;
/** The two windows, in nights back from today, today included. */
export const WINDOWS = [7, 14] as const;
export type Window = (typeof WINDOWS)[number];
/** A window with fewer counted nights than this gives no figure. */
export const DEBT_MIN_NIGHTS = 3;
const MAX_PAUSES = 24;

export type Pause = { from: string; to: string | null };
export type SleepNeedState = { needMinutes: number | null; pauses: Pause[] };
export const emptyNeed = (): SleepNeedState => ({ needMinutes: null, pauses: [] });

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const stateSchema = z.object({
  needMinutes: z.number().int().min(NEED_MIN_MINUTES).max(NEED_MAX_MINUTES).nullable().catch(null),
  pauses: z.array(z.object({ from: day, to: day.nullable() })).catch([]),
});

/** What is on the phone, or nothing at all when it is damaged: a bad value never becomes a target. */
export function parseNeed(raw: string | null): SleepNeedState {
  if (!raw) return emptyNeed();
  try {
    const parsed = stateSchema.safeParse(JSON.parse(raw));
    return parsed.success ? { ...parsed.data, pauses: parsed.data.pauses.slice(-MAX_PAUSES) } : emptyNeed();
  } catch {
    return emptyNeed();
  }
}

export const SLEEP_NEED_KEY = 'trials.sleep-need.v1';

/** A storage failure throws: it is not "nothing saved" (#4824). The caller shows it and never writes over the key. */
export async function readNeed(storage: ScopedStorage): Promise<SleepNeedState> {
  return readStored(storage, SLEEP_NEED_KEY, parseNeed, undefined, (v) => JSON.stringify(v));
}
/** Removes the typed need and the pauses: only the person's own confirmed delete does this. Touches this key alone. */
export const removeNeed = (storage: ScopedStorage) => removeWithCopies(storage, SLEEP_NEED_KEY);

export const DELETE_NEED_CONFIRM = {
  title: 'Delete your sleep need?',
  message: 'Your typed sleep need and your pauses are removed from this phone. Nothing else in the app changes, and Sleep debt asks for a need again.',
  confirm: 'Delete my sleep need',
  cancel: 'Keep it',
} as const;

export const saveNeed = (storage: ScopedStorage, state: SleepNeedState) => storage.set(SLEEP_NEED_KEY, JSON.stringify(state));

/** A typed need in hours and minutes as minutes, or null when it is not a whole figure from 4 h to 12 h. */
export function needFromParts(hours: string, minutes: string): number | null {
  const clean = (text: string) => (/^\d{1,2}$/.test(text.trim()) ? Number(text.trim()) : null);
  const h = clean(hours);
  const m = minutes.trim() === '' ? 0 : clean(minutes);
  if (h === null || m === null || m > 59) return null;
  const total = h * 60 + m;
  return total >= NEED_MIN_MINUTES && total <= NEED_MAX_MINUTES ? total : null;
}

/** The stepper text for a saved need; what the screen shows again after Cancel drops an abandoned draft. */
export const partsFromNeed = (needMinutes: number): { hours: string; minutes: string } => ({
  hours: String(Math.floor(needMinutes / 60)),
  minutes: String(needMinutes % 60),
});

/** The target editor's state: the stepper text and whether it is open over a saved need. */
export type NeedDraft = { hours: string; minutes: string; editing: boolean };

/** What Cancel leaves: the saved need's text in the steppers and the editor closed, so an abandoned draft is gone. */
export const draftAfterCancel = (savedMinutes: number): NeedDraft => ({ ...partsFromNeed(savedMinutes), editing: false });

export const isPaused = (state: SleepNeedState, today: string) => state.pauses.some((p) => p.to === null && p.from <= today);

/** Pausing starts a range today; resuming closes it today, so nights since the pause began stay out. */
export function setPaused(state: SleepNeedState, paused: boolean, today: string): SleepNeedState {
  if (paused === isPaused(state, today)) return state;
  if (paused) return { ...state, pauses: [...state.pauses, { from: today, to: null }].slice(-MAX_PAUSES) };
  return { ...state, pauses: state.pauses.map((p) => (p.to === null ? { ...p, to: p.from > today ? p.from : today } : p)) };
}

/**
 * A night is dated the day it ended. The night that ended on the day a pause began was slept before it,
 * so it stays in; the pause leaves out the nights that end after its first day, up to its last day.
 */
const inPause = (pauses: readonly Pause[], date: string) => pauses.some((p) => date > p.from && (p.to === null || date <= p.to));

export type SleepNight = {
  date: string;
  durationHours?: number | null;
  partialNightAt?: string | null;
  recordingIncomplete?: boolean | null;
  provisional?: boolean;
};

export type Debt = {
  window: Window;
  /** Nights counted: one per date, with a duration, not marked partial, not provisional, not paused. */
  nights: number;
  /** Minutes behind the need over the window, never below zero; null with too few nights to say. */
  debtMinutes: number | null;
};

/**
 * The ledger over the last `window` nights, oldest first: a night shorter than the need adds the gap, a
 * longer one pays it back, and the total never drops below zero. `nights` are the sleep list's rows,
 * which are nights already (naps are dropped by the list, `mergeByDate`); a night the person marked
 * partial or the source says was not fully recorded is left out as the sleep averages leave it out, and
 * so is a night inside a pause. A date is read with either separator.
 */
export function sleepDebt(
  nights: readonly SleepNight[],
  needMinutes: number,
  pauses: readonly Pause[],
  today: string,
  window: Window,
): Debt {
  const from = shiftDateStr(today, -(window - 1));
  const byDate = new Map<string, number>();
  for (const night of nights) {
    const date = night.date.replace(/\//g, '-');
    if (date < from || date > today || night.provisional || isPartialNight(night) || inPause(pauses, date) || byDate.has(date)) continue;
    const hours = night.durationHours;
    if (typeof hours !== 'number' || !Number.isFinite(hours) || hours <= 0) continue;
    byDate.set(date, Math.round(hours * 60));
  }
  let debt = 0;
  for (const date of [...byDate.keys()].sort()) debt = Math.max(0, debt + (needMinutes - byDate.get(date)!));
  return { window, nights: byDate.size, debtMinutes: byDate.size < DEBT_MIN_NIGHTS ? null : debt };
}

/** "20 min", "3 h", "3 h 20 min". */
export function durationText(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60);
  const rest = m % 60;
  if (h === 0) return `${rest} min`;
  return rest === 0 ? `${h} h` : `${h} h ${rest} min`;
}

/** The one plain line for a window; no advice. */
export function debtLine(debt: Debt): string {
  if (debt.debtMinutes === null) return `${notEnough('nights', debt.nights, DEBT_MIN_NIGHTS, `in the last ${debt.window}`)}.`;
  return debt.debtMinutes === 0 ? 'Nothing behind your own target.' : `${durationText(debt.debtMinutes)} behind your own target.`;
}

/** The label a window's card is read by: "Last 7 nights: 3 h 20 min behind your own target. Based on 6 nights." */
export function debtLabel(debt: Debt): string {
  return `Last ${debt.window} nights: ${debtLine(debt)}${debt.debtMinutes === null ? '' : ` Based on ${debt.nights} ${debt.nights === 1 ? 'night' : 'nights'}.`}`;
}
