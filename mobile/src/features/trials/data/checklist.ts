import { readStored } from './damaged';
import { z } from 'zod';
import { formatDateDisplay, normalizeDateParamIso, shiftDateStr } from '@trainingai/shared/date-utils';
import { formatLoadKg, formatSessionLength } from '@trainingai/shared/format/units';
import { plural } from '@trainingai/shared/format/plural';
import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';
import { notEnough } from './not-enough';
import { durationText } from './sleep-debt';
import { MIN_LENGTH_SESSIONS, sessionLength } from './session-length';
import type { LiftingSession } from './shared-reads';

/**
 * Pre-session checklist (#4816): a short list the person writes ("water bottle", "strap charged"), each item a tick
 * for today only, and four read-only facts for tonight above it: the session and its usual length, the time since
 * the last food, last night's sleep, and the top set from last time of the session's first lift. The list and the
 * day's ticks are kept on this phone under the account's key, never sent. A tick belongs to the local day it was
 * made on (`todayInTz` is the caller's), so at midnight every item reads unticked without anything being cleared.
 * A fact that cannot be read says so in its own line. It changes no plan and writes nothing to a workout.
 */
export const CHECKLIST_KEY = 'trials.checklist.v1';
export const MAX_ITEMS = 15;
export const MAX_ITEM_CHARS = 40;

export type ChecklistItem = { id: string; text: string };
export type ChecklistState = { items: ChecklistItem[]; ticks: { day: string | null; ids: string[] } };
export const emptyChecklist = (): ChecklistState => ({ items: [], ticks: { day: null, ids: [] } });

const clean = (text: string) => text.replace(/\s+/g, ' ').trim();
const itemSchema = z.object({ id: z.string().min(1).max(20), text: z.string() });
const stateSchema = z.object({
  items: z.array(z.unknown()).catch([]),
  ticks: z.object({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().catch(null), ids: z.array(z.string()).catch([]) }).catch({ day: null, ids: [] }),
});

/** What is on the phone: a damaged item is dropped alone, and the list is cut to its limits whatever was saved. */
export function parseChecklist(raw: string | null): ChecklistState {
  if (!raw) return emptyChecklist();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return emptyChecklist();
  }
  const result = stateSchema.safeParse(parsed);
  if (!result.success) return emptyChecklist();
  const seen = new Set<string>();
  const items: ChecklistItem[] = [];
  for (const value of result.data.items) {
    const item = itemSchema.safeParse(value);
    if (!item.success) continue;
    const text = clean(item.data.text);
    if (!text || text.length > MAX_ITEM_CHARS || seen.has(item.data.id)) continue;
    seen.add(item.data.id);
    items.push({ id: item.data.id, text });
    if (items.length >= MAX_ITEMS) break;
  }
  return { items, ticks: { day: result.data.ticks.day, ids: result.data.ticks.ids.filter((id) => seen.has(id)) } };
}

/** A storage failure throws: it is not "nothing saved" (#4824). The caller shows it and never writes over the key. */
export async function readChecklist(storage: ScopedStorage): Promise<ChecklistState> {
  return readStored(storage, CHECKLIST_KEY, parseChecklist, undefined, (v) => JSON.stringify(v));
}
export const saveChecklist = (storage: ScopedStorage, value: ChecklistState) => storage.set(CHECKLIST_KEY, JSON.stringify(value));

/** The ids ticked today: ticks made on an earlier day are not today's. */
export const tickedToday = (state: ChecklistState, today: string): ReadonlySet<string> =>
  new Set(state.ticks.day === today ? state.ticks.ids : []);

/** Ticks or unticks one item for `today`; a tick left from an earlier day is dropped first. */
export function toggleItem(state: ChecklistState, id: string, today: string): ChecklistState {
  if (!state.items.some((item) => item.id === id)) return state;
  const now = new Set(tickedToday(state, today));
  if (now.has(id)) now.delete(id);
  else now.add(id);
  return { ...state, ticks: { day: today, ids: [...now] } };
}

export type AddResult = { ok: true; state: ChecklistState } | { ok: false; reason: string };

/** Adds an item: whitespace collapsed, 1 to 40 characters, no repeat of an item already there, 15 at most. */
export function addItem(state: ChecklistState, text: string): AddResult {
  const value = clean(text);
  if (!value) return { ok: false, reason: 'Type an item first.' };
  if (value.length > MAX_ITEM_CHARS) return { ok: false, reason: `An item can be up to ${MAX_ITEM_CHARS} characters.` };
  if (state.items.length >= MAX_ITEMS) return { ok: false, reason: `The list holds up to ${MAX_ITEMS} items. Remove one to add another.` };
  if (state.items.some((item) => item.text.toLowerCase() === value.toLowerCase())) return { ok: false, reason: 'That item is already on the list.' };
  const next = Math.max(0, ...state.items.map((item) => Number(item.id.slice(1)) || 0)) + 1;
  return { ok: true, state: { ...state, items: [...state.items, { id: `c${next}`, text: value }] } };
}

export function removeItem(state: ChecklistState, id: string): ChecklistState {
  return { items: state.items.filter((item) => item.id !== id), ticks: { ...state.ticks, ids: state.ticks.ids.filter((tick) => tick !== id) } };
}

/** The last food on the phone: its time, none logged in the days looked at, or those days not read. */
export type FoodFact = { kind: 'at'; at: number } | { kind: 'none' } | { kind: 'unread' };
/** Last night's sleep: its hours, none recorded for it, or the nights not read. */
export type SleepFact = { kind: 'hours'; hours: number } | { kind: 'partial' } | { kind: 'none' } | { kind: 'unread' };

type SleepRow = { date: string; durationHours?: number | null; provisional?: boolean; partialNightAt?: string | null; recordingIncomplete?: boolean | null };

/** The night that ended today: its hours when it is finished and whole, else why there are none. */
export function sleepFact(rows: readonly SleepRow[] | null | undefined, today: string): SleepFact {
  if (!rows) return { kind: 'unread' };
  const night = rows.find((row) => normalizeDateParamIso(row.date) === today);
  if (!night) return { kind: 'none' };
  if (night.provisional || night.partialNightAt || night.recordingIncomplete) return { kind: 'partial' };
  const hours = night.durationHours;
  return typeof hours === 'number' && Number.isFinite(hours) && hours > 0 ? { kind: 'hours', hours } : { kind: 'none' };
}

/** The latest food time on the days given, at or before `now`; a time still ahead of the clock is no food yet eaten. */
export function lastFoodFact(days: readonly { date: string; held: boolean; loggedAt: readonly string[] }[], now: number): FoodFact {
  if (days.every((day) => !day.held && day.loggedAt.length === 0)) return { kind: 'unread' };
  let best: number | null = null;
  for (const day of days) {
    for (const at of day.loggedAt) {
      const time = Date.parse(at);
      if (Number.isFinite(time) && time <= now && (best === null || time > best)) best = time;
    }
  }
  return best === null ? { kind: 'none' } : { kind: 'at', at: best };
}

export type SessionInput = {
  id: string;
  name: string;
  firstLift: { name: string; lastWeights: readonly number[]; lastReps?: readonly number[]; lastDate?: string | null } | null;
};

/** The heaviest set from last time of the lift, with its reps and day: "100 kg × 5, 12 Dec". */
export function topSetText(lift: NonNullable<SessionInput['firstLift']>): string | null {
  let at = -1;
  lift.lastWeights.forEach((weight, index) => {
    if (Number.isFinite(weight) && weight > 0 && (at < 0 || weight > lift.lastWeights[at])) at = index;
  });
  if (at < 0) return null;
  const reps = lift.lastReps?.[at];
  const day = lift.lastDate ? normalizeDateParamIso(lift.lastDate) : null;
  return `${formatLoadKg(lift.lastWeights[at])}${typeof reps === 'number' && reps > 0 ? ` × ${reps}` : ''}${day ? `, ${formatDateDisplay(day, 'short')}` : ''}`;
}

export type ChecklistFacts = {
  session: string;
  food: string;
  sleep: string;
  topSet: string | null;
  ticks: string;
  /** Every line in one read, for TalkBack. */
  label: string;
};

/** The four facts and the tick count, each in its own line; a fact that could not be read says so. */
export function checklistFacts(input: {
  session: SessionInput | null;
  lifts: readonly Pick<LiftingSession, 'startedAt' | 'endedAt' | 'sessionId' | 'pausedSec'>[] | null;
  food: FoodFact;
  sleep: SleepFact;
  now: number;
  ticked: number;
  total: number;
}): ChecklistFacts {
  const { session, lifts, food, sleep, now } = input;
  let sessionLine: string;
  if (!session) sessionLine = 'Next session: none planned.';
  else if (!lifts) sessionLine = `Next session: ${session.name}. Its usual length could not be read.`;
  else {
    const length = sessionLength(lifts, session.id);
    sessionLine = length.enough
      ? `Next session: ${session.name}, usually ${formatSessionLength(length.medianMin!)}.`
      : `Next session: ${session.name}. ${notEnough('sessions', length.count, MIN_LENGTH_SESSIONS, 'for its usual length')}.`;
  }
  const foodLine =
    food.kind === 'at'
      ? Math.floor((now - food.at) / 60_000) < 1
        ? 'Last food just now.'
        : `Last food ${durationText(Math.floor((now - food.at) / 60_000))} ago.`
      : food.kind === 'none'
        ? 'No food logged today or yesterday.'
        : 'Your food log could not be read.';
  const sleepLine =
    sleep.kind === 'hours'
      ? `Slept ${(Math.round(sleep.hours * 10) / 10).toFixed(1)} h.`
      : sleep.kind === 'partial'
        ? 'Last night’s sleep is not fully recorded.'
        : sleep.kind === 'none'
          ? 'No sleep recorded for last night.'
          : 'Last night’s sleep could not be read.';
  let topSet: string | null = null;
  if (session?.firstLift) {
    const text = topSetText(session.firstLift);
    topSet = text ? `Last time, ${session.firstLift.name}: ${text}.` : `No earlier set logged for ${session.firstLift.name}.`;
  }
  const ticks = input.total === 0 ? 'Nothing on your list yet.' : `${input.ticked} of ${input.total} ticked.`;
  return { session: sessionLine, food: foodLine, sleep: sleepLine, topSet, ticks, label: [sessionLine, foodLine, sleepLine, topSet, ticks].filter(Boolean).join(' ') };
}

/** The day before `today`, for the food read. */
export const yesterdayOf = (today: string) => shiftDateStr(today, -1);

export const CHECKLIST_LOCAL_NOTE =
  'Your list and ticks are kept on this phone only. They are not sent anywhere and are lost if the app is reinstalled. Ticks start again each day at midnight, and turning this Trial off keeps your list.';
export const itemCountText = (count: number) => `${plural(count, 'item', 'items')} of ${MAX_ITEMS}`;
