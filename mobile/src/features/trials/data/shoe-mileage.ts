import { z } from 'zod';
import { formatDateDisplay, normalizeDateParamIso, shiftDateStr } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { formatDistanceKm } from '@trainingai/shared/format/units';
import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';
import { readStored } from './damaged.ts';
import { RACE_DAYS, raceRunsSpec } from './race-trial';

/**
 * Shoe mileage: the person names a shoe and the day they started wearing it, and the page adds up the distance
 * of the runs since that day. It reads the 90-day run list the run Trials read, so a start date older than that
 * says plainly that the runs before the list are not counted, rather than showing a total that reads as the
 * whole. It has no reminder, no "replace" line and no target: the number is the sum and nothing more. The names
 * and dates are typed by the person, kept on this phone under one key and never sent; switching the Trial off
 * keeps them (#4824).
 */
export const SHOES_KEY = 'trials.shoe-mileage.v1';
export const SHOES_MAX = 8;
export const SHOE_NAME_MAX = 40;
export const shoeRunsSpec = raceRunsSpec;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export type Shoe = { date: string; name: string };
export type ShoesState = Shoe[];
export const emptyShoes = (): ShoesState => [];

/** A name as typed, tidied: one line, single spaces, 1 to 40 characters, else null. */
export function cleanShoeName(text: string): string | null {
  const tidy = text.replace(/\s+/g, ' ').trim();
  return tidy.length >= 1 && tidy.length <= SHOE_NAME_MAX ? tidy : null;
}

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const entrySchema = z.object({ date: z.string().regex(DATE), name: z.string() });
/** Newest start first; the same day by name. */
const sorted = (list: readonly Shoe[]) => [...list].sort((a, b) => (a.date === b.date ? a.name.localeCompare(b.name) : a.date < b.date ? 1 : -1));

/** What is on the phone. A damaged entry, a repeated name and anything past the limit are dropped on their own. */
export function parseShoes(raw: string | null): ShoesState {
  if (!raw) return emptyShoes();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return emptyShoes();
  }
  if (!Array.isArray(parsed)) return emptyShoes();
  const out: Shoe[] = [];
  for (const value of parsed) {
    const entry = entrySchema.safeParse(value);
    const date = entry.success ? normalizeDateParamIso(entry.data.date) : null;
    const name = entry.success ? cleanShoeName(entry.data.name) : null;
    if (date && name && !out.some((s) => sameName(s.name, name)) && out.length < SHOES_MAX) out.push({ date, name });
  }
  return sorted(out);
}

/** A storage failure throws: it is not "nothing saved" (#4824). The caller shows it and never writes over the key. */
export async function readShoes(storage: ScopedStorage): Promise<ShoesState> {
  return readStored(storage, SHOES_KEY, parseShoes, undefined, (v) => JSON.stringify(v));
}
export const saveShoes = (storage: ScopedStorage, state: ShoesState) => storage.set(SHOES_KEY, JSON.stringify(state));

/** Why a new shoe cannot be added, in words; null when it can. The start is a local day, today or earlier. */
export function shoeError(list: readonly Shoe[], nameText: string, dateText: string, today: string): string | null {
  const name = cleanShoeName(nameText);
  if (name === null) return `Give the shoe a name of 1 to ${SHOE_NAME_MAX} characters.`;
  const date = normalizeDateParamIso(dateText.trim());
  if (!date) return 'Enter the start date as year-month-day, for example 2026-11-03.';
  if (date > today) return 'A shoe starts today or earlier.';
  if (date < '2000-01-01') return 'Enter a date from 2000 on.';
  if (list.some((s) => sameName(s.name, name))) return 'A shoe with that name is already here.';
  if (list.length >= SHOES_MAX) return `You can keep up to ${SHOES_MAX} shoes. Remove one first.`;
  return null;
}

/** The shoes with one added (check `shoeError` first). */
export function withShoe(list: readonly Shoe[], nameText: string, dateText: string): ShoesState {
  const name = cleanShoeName(nameText);
  const date = normalizeDateParamIso(dateText.trim());
  if (!name || !date || list.some((s) => sameName(s.name, name)) || list.length >= SHOES_MAX) return [...list];
  return sorted([...list, { date, name }]);
}
export const withoutShoe = (list: readonly Shoe[], name: string): ShoesState => list.filter((s) => s.name !== name);

type Log = { date: string; activityType: string; distanceKm?: number | null };

export type ShoeCard = { name: string; title: string; count: string; lines: string[]; spoken: string };

/** The first day the run list reaches: the oldest of the days it was read for. */
export const runListStart = (today: string) => shiftDateStr(today, -(RACE_DAYS - 1));

/**
 * Each shoe's distance: the runs with a distance from its start day to today, summed. A start day before the run
 * list begins counts from the list's first day and says so.
 */
export function shoeCards(logs: readonly Log[], shoes: readonly Shoe[], today: string): ShoeCard[] {
  const listStart = runListStart(today);
  const runs = logs.flatMap((log) => {
    const km = log.distanceKm;
    const date = normalizeDateParamIso(log.date);
    if (log.activityType !== 'run' || !date || date > today) return [];
    return [{ date, km: typeof km === 'number' && Number.isFinite(km) && km > 0 ? km : null }];
  });
  return sorted(shoes).map((shoe) => {
    const from = shoe.date < listStart ? listStart : shoe.date;
    const since = runs.filter((run) => run.date >= from);
    const counted = since.flatMap((run) => (run.km === null ? [] : [{ km: run.km }]));
    const total = counted.reduce((sum, run) => sum + run.km, 0);
    const title = shoe.name;
    const count = `Since ${formatDateDisplay(shoe.date, 'short')}`;
    const figure =
      counted.length === 0 ? (since.length === 0 ? 'No runs since that day' : 'Runs since then have no distance saved') : `${formatDistanceKm(total)} in ${plural(counted.length, 'run', 'runs')}`;
    const lines = shoe.date < listStart ? [figure, `Your start date is before ${formatDateDisplay(listStart, 'short')}, the first day the run list reaches, so earlier runs are not counted.`] : [figure];
    return { name: shoe.name, title, count, lines, spoken: `${title}. ${count}. ${lines.join(' ')}` };
  });
}

/** The shoes while there is no run list to add up: each still shows and can be removed, and no distance is claimed. */
export function unmeasuredShoeCards(shoes: readonly Shoe[], why: string): ShoeCard[] {
  return sorted(shoes).map((shoe) => {
    const count = `Since ${formatDateDisplay(shoe.date, 'short')}`;
    return { name: shoe.name, title: shoe.name, count, lines: [why], spoken: `${shoe.name}. ${count}. ${why}` };
  });
}

export const SHOES_NOTE =
  'The distance is the runs with a distance saved, from the start day to today. The run list reaches back 90 days. Treadmill sessions are not counted. It shows the sum and nothing more: no reminder, no limit, and nothing in your training changes.';
export const SHOES_LOCAL_NOTE = 'Your shoe names and start dates stay on this phone. They are not in anything you share.';
export const DELETE_SHOES_CONFIRM = 'Delete every shoe name and start date you saved here? This cannot be undone.';
export const SHOES_EMPTY = 'Add a shoe and the day you started wearing it to see the distance of your runs since.';
