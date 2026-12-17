import { readStored, removeWithCopies } from './damaged';
import { z } from 'zod';
import { MIN_GROUP_N } from '@trainingai/shared/health/correlation';
import { notEnough, notEnoughInline } from './not-enough';
import { DEFAULT_TZ, normalizeDateParamIso, shiftDateStr, toAestDay } from '@trainingai/shared/date-utils';
import { capitalize } from '@trainingai/shared/format/capitalize';
import { formatFixed } from '@trainingai/shared/format/number';
import { plural } from '@trainingai/shared/format/plural';
import { groupedComparison, type GroupFigure } from '@trainingai/shared/health/grouped-comparison';
import { mean } from '@trainingai/shared/stats';
import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';
import { eveningStart, type LateNight } from './late-sessions.ts';
import type { LiftingSession } from './shared-reads.ts';
import { usableNightsOf } from './weekday-weekend.ts';

/**
 * Notes and tags on days (#4809). A short note and tags from a list the person edits, on a day or on a lifting
 * session, kept on this phone under the account's own key and never sent anywhere. For each tag, the tagged days
 * are set beside the other days on next-night sleep, resting heart rate, HRV and strength on lifting days, through
 * `groupedComparison` (the grouping and the 5-day floor the other Trials use). No score, plan or screen reads a note.
 * Switching the Trial off keeps them (#4788); only "Delete my notes", after a confirm step, removes the key.
 */
export const NOTES_KEY = 'trials.day-notes.v1';
export const NOTE_MAX_CHARS = 300;
export const TAGS_MAX = 20;
export const TAG_MAX_CHARS = 30;
/** Entries kept of each kind, so a stored value can never grow without limit. */
export const ENTRIES_MAX = 800;
/** The days compared: the nights the sleep read covers. */
export const NOTES_DAYS = 56;

export type Entry = { note: string; tags: string[] };
export type SessionEntry = Entry & { date: string };
export type NotesState = { tags: string[]; days: Record<string, Entry>; sessions: Record<string, SessionEntry> };
export const emptyNotes = (): NotesState => ({ tags: [], days: {}, sessions: {} });

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A tag as typed, tidied: one line, single spaces, 1 to 30 characters, else null. */
export function cleanTag(text: string): string | null {
  const tidy = text.replace(/\s+/g, ' ').trim();
  return tidy.length >= 1 && tidy.length <= TAG_MAX_CHARS ? tidy : null;
}
const sameTag = (a: string, b: string) => a.toLocaleLowerCase() === b.toLocaleLowerCase();

/** Each tag cleaned, repeats dropped, at most `TAGS_MAX`. */
function cleanTags(tags: readonly unknown[]): string[] {
  const out: string[] = [];
  for (const raw of tags) {
    const tag = typeof raw === 'string' ? cleanTag(raw) : null;
    if (tag && !out.some((have) => sameTag(have, tag)) && out.length < TAGS_MAX) out.push(tag);
  }
  return out;
}

const entrySchema = z.object({ note: z.string().catch('').transform((t) => t.slice(0, NOTE_MAX_CHARS)), tags: z.array(z.unknown()).catch([]) });
const sessionSchema = entrySchema.extend({ date: z.string().regex(DATE) });

/** What is on the phone. Anything damaged is dropped on its own, so one bad entry never takes the rest with it. */
export function parseNotes(raw: string | null): NotesState {
  if (!raw) return emptyNotes();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return emptyNotes();
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return emptyNotes();
  const source = parsed as Record<string, unknown>;
  const tags = cleanTags(Array.isArray(source.tags) ? source.tags : []);
  const known = (list: readonly unknown[]) => cleanTags(list).filter((tag) => tags.some((have) => sameTag(have, tag))).map((tag) => tags.find((have) => sameTag(have, tag))!);
  const state = emptyNotes();
  state.tags = tags;
  const days = source.days && typeof source.days === 'object' && !Array.isArray(source.days) ? Object.entries(source.days) : [];
  for (const [date, value] of days.slice(0, ENTRIES_MAX)) {
    const entry = entrySchema.safeParse(value);
    if (!DATE.test(date) || !entry.success) continue;
    const tidy = { note: entry.data.note, tags: known(entry.data.tags) };
    if (tidy.note !== '' || tidy.tags.length > 0) state.days[date] = tidy;
  }
  const sessions = source.sessions && typeof source.sessions === 'object' && !Array.isArray(source.sessions) ? Object.entries(source.sessions) : [];
  for (const [id, value] of sessions.slice(0, ENTRIES_MAX)) {
    const entry = sessionSchema.safeParse(value);
    if (!id || id.length > 80 || !entry.success) continue;
    const tidy = { date: entry.data.date, note: entry.data.note, tags: known(entry.data.tags) };
    if (tidy.note !== '' || tidy.tags.length > 0) state.sessions[id] = tidy;
  }
  return state;
}

/** A storage failure throws: it is not "nothing saved" (#4824). The caller shows it and never writes over the key. */
export async function readNotes(storage: ScopedStorage): Promise<NotesState> {
  return readStored(storage, NOTES_KEY, parseNotes, undefined, (v) => JSON.stringify(v));
}

/** Saves the notes; an empty set removes the key, which is what "Delete my notes" does. Only this key is touched. */
export async function saveNotes(storage: ScopedStorage, state: NotesState): Promise<void> {
  const empty = state.tags.length === 0 && Object.keys(state.days).length === 0 && Object.keys(state.sessions).length === 0;
  if (empty) await removeWithCopies(storage, NOTES_KEY);
  else await storage.set(NOTES_KEY, JSON.stringify(state));
}

/** Adds a tag to the list. A repeat, an empty or over-long tag, or a full list leaves it as it was and says why. */
export function addTag(state: NotesState, text: string): { state: NotesState; error: string | null } {
  const tag = cleanTag(text);
  if (!tag) return { state, error: `A tag is 1 to ${TAG_MAX_CHARS} characters.` };
  if (state.tags.some((have) => sameTag(have, tag))) return { state, error: 'That tag is already in your list.' };
  if (state.tags.length >= TAGS_MAX) return { state, error: `Your list holds ${TAGS_MAX} tags. Remove one to add another.` };
  return { state: { ...state, tags: [...state.tags, tag] }, error: null };
}

const withoutTag = (entry: Entry, tag: string): Entry => ({ ...entry, tags: entry.tags.filter((t) => !sameTag(t, tag)) });
const isEmpty = (entry: Entry) => entry.note === '' && entry.tags.length === 0;

/** Takes a tag out of the list and off every day and session it was on; a note stays even if its last tag goes. */
export function removeTag(state: NotesState, tag: string): NotesState {
  const next = emptyNotes();
  next.tags = state.tags.filter((t) => !sameTag(t, tag));
  for (const [date, entry] of Object.entries(state.days)) {
    const kept = withoutTag(entry, tag);
    if (!isEmpty(kept)) next.days[date] = kept;
  }
  for (const [id, entry] of Object.entries(state.sessions)) {
    const kept = { ...withoutTag(entry, tag), date: entry.date };
    if (!isEmpty(kept)) next.sessions[id] = kept;
  }
  return next;
}

/** The entry as it will be kept: the note cut to 300, only tags from the list, none twice. */
function tidyEntry(state: NotesState, note: string, tags: readonly string[]): Entry {
  const listed = tags.map((tag) => state.tags.find((have) => sameTag(have, tag))).filter((t): t is string => !!t);
  return { note: note.slice(0, NOTE_MAX_CHARS), tags: [...new Set(listed)] };
}

/**
 * Why a new day or session cannot be added: `ENTRIES_MAX` of each kind are kept, and a read drops what is past it, so the
 * limit is held on write. Changing or clearing one that is already kept is always allowed. Null when there is room.
 */
export function entryLimitError(state: NotesState, target: { kind: 'day'; date: string } | { kind: 'session'; id: string }): string | null {
  const kept = target.kind === 'day' ? state.days : state.sessions;
  const key = target.kind === 'day' ? (normalizeDateParamIso(target.date) ?? target.date) : target.id;
  if (key in kept || Object.keys(kept).length < ENTRIES_MAX) return null;
  return target.kind === 'day'
    ? `Your notes hold ${ENTRIES_MAX} days. Remove a day’s note to add another.`
    : `Your notes hold ${ENTRIES_MAX} sessions. Remove a session’s note to add another.`;
}

/** Sets a day's note and tags; empty clears the day. A date that is not a calendar day, or a new day past the limit, changes nothing. */
export function setDayEntry(state: NotesState, date: string, note: string, tags: readonly string[]): NotesState {
  const day = normalizeDateParamIso(date);
  if (!day || !DATE.test(day)) return state;
  if (entryLimitError(state, { kind: 'day', date: day })) return state;
  const days = { ...state.days };
  const entry = tidyEntry(state, note, tags);
  if (isEmpty(entry)) delete days[day];
  else days[day] = entry;
  return { ...state, days };
}

/** Sets a session's note and tags. The session's local day is kept with it, so its tags reach that day's comparison. */
export function setSessionEntry(state: NotesState, id: string, date: string, note: string, tags: readonly string[]): NotesState {
  const day = normalizeDateParamIso(date);
  if (!id || id.length > 80 || !day) return state;
  if (entryLimitError(state, { kind: 'session', id })) return state;
  const sessions = { ...state.sessions };
  const entry = tidyEntry(state, note, tags);
  if (isEmpty(entry)) delete sessions[id];
  else sessions[id] = { ...entry, date: day };
  return { ...state, days: state.days, sessions };
}

/** Every day a tag is on, by the day itself or by a session that day, newest first. */
export function daysTagged(state: NotesState, tag: string): string[] {
  const days = new Set<string>();
  for (const [date, entry] of Object.entries(state.days)) if (entry.tags.some((t) => sameTag(t, tag))) days.add(date);
  for (const entry of Object.values(state.sessions)) if (entry.tags.some((t) => sameTag(t, tag))) days.add(entry.date);
  return [...days].sort().reverse();
}

type Metric = 'sleep' | 'restingHr' | 'hrv' | 'strength';
const METRICS = ['sleep', 'restingHr', 'hrv', 'strength'] as const satisfies readonly Metric[];
const positive = (v: number | null | undefined): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);

export type TagComparison = {
  tag: string;
  /** Tagged days inside the compared window, and all tagged days. */
  taggedDays: number;
  allTaggedDays: number;
  otherDays: number;
  /** The tagged days reached the floor, so figures may be shown. */
  enough: boolean;
  figures: Record<Metric, { tagged: GroupFigure; other: GroupFigure }>;
};

/**
 * Per tag, the tagged days against the other days of the last 56 (today is left out: its night is not over). The
 * night of a day is the one that began that evening (`eveningStart`, as Late sessions and sleep places it); only
 * measured nights count (`usableNightsOf`). Strength is a lifting day's mean of its sessions. A day with no night
 * or no session is still a day of its group, and counts in a figure only where that figure was recorded.
 */
export function tagComparisons(
  state: NotesState,
  lifts: readonly Pick<LiftingSession, 'date' | 'strengthPct'>[],
  nights: readonly LateNight[],
  today: string,
  timezone: string | undefined,
): TagComparison[] {
  const tz = timezone ?? DEFAULT_TZ;
  const first = shiftDateStr(today, -NOTES_DAYS);
  const last = shiftDateStr(today, -1);
  const nightOf = new Map<string, LateNight>();
  for (const night of usableNightsOf(nights)) {
    const bed = night.sleepStart ? new Date(night.sleepStart) : null;
    if (!bed || Number.isNaN(bed.getTime())) continue;
    const day = toAestDay(eveningStart(bed, tz), tz);
    const have = nightOf.get(day);
    if (!have || (night.durationHours ?? 0) > (have.durationHours ?? 0)) nightOf.set(day, night);
  }
  const strengthOf = new Map<string, number[]>();
  for (const lift of lifts) {
    const day = normalizeDateParamIso(lift.date);
    const pct = positive(lift.strengthPct);
    if (day && pct !== null) strengthOf.set(day, [...(strengthOf.get(day) ?? []), pct]);
  }
  const window: string[] = [];
  for (let day = first; day <= last; day = shiftDateStr(day, 1)) window.push(day);
  return state.tags.map((tag) => {
    const all = daysTagged(state, tag);
    const tagged = new Set(all);
    const rows = window.map((day) => {
      const night = nightOf.get(day);
      const sessions = strengthOf.get(day);
      return {
        group: (tagged.has(day) ? 'tagged' : 'other') as 'tagged' | 'other',
        values: {
          sleep: positive(night?.durationHours) === null ? null : positive(night?.durationHours)! * 60,
          restingHr: positive(night?.lowestHeartRate),
          hrv: positive(night?.averageHrvMs),
          strength: sessions ? mean(sessions) : null,
        } as Record<Metric, number | null>,
      };
    });
    const [t, o] = groupedComparison(rows, ['tagged', 'other'] as const, METRICS);
    return {
      tag,
      taggedDays: t.days,
      allTaggedDays: all.length,
      otherDays: o.days,
      enough: t.enough,
      figures: Object.fromEntries(METRICS.map((m) => [m, { tagged: t.metrics[m], other: o.metrics[m] }])) as TagComparison['figures'],
    };
  });
}

const change = (diff: number, unit: string, more: string, less: string, digits: number) => {
  const shown = formatFixed(Math.abs(diff), digits);
  return Number(shown) === 0 ? null : `${shown}${unit ? ` ${unit}` : ''} ${diff > 0 ? more : less}`;
};

const METRIC_WORDS: Record<Metric, { name: string; describe: (diff: number) => string }> = {
  sleep: { name: 'sleep', describe: (d) => (change(Math.round(d), 'min', 'more sleep', 'less sleep', 0) ?? 'no difference in sleep') },
  restingHr: { name: 'resting heart rate', describe: (d) => (change(d, 'bpm', 'higher resting heart rate', 'lower resting heart rate', 1) ?? 'no difference in resting heart rate') },
  hrv: { name: 'HRV', describe: (d) => (change(d, 'ms', 'higher HRV', 'lower HRV', 1) ?? 'no difference in HRV') },
  strength: {
    name: 'strength on lifting days',
    describe: (d) => (change(d, 'points', 'higher strength on lifting days', 'lower strength on lifting days', 1) ?? 'no difference in strength on lifting days'),
  },
};

/** One tag read whole, for the screen and for TalkBack: "Travelling, 6 days", then each figure with both counts. */
export function tagLines(c: TagComparison): { title: string; lines: string[]; label: string } {
  const title = `${c.tag}, ${plural(c.allTaggedDays, 'day', 'days')}`;
  if (c.allTaggedDays === 0) {
    const lines = ['No days tagged yet.'];
    return { title, lines, label: `${title}. ${lines[0]}` };
  }
  if (!c.enough) {
    const lines = [notEnough('days', c.taggedDays, MIN_GROUP_N, `in the last ${NOTES_DAYS}`)];
    return { title, lines, label: `${title}: ${lines[0]}.` };
  }
  const lines = METRICS.map((m) => {
    const { tagged, other } = c.figures[m];
    const n = `n=${tagged.n} vs ${other.n}`;
    if (tagged.mean === null || other.mean === null) return `${capitalize(METRIC_WORDS[m].name)}: ${notEnoughInline('days', Math.min(tagged.n, other.n), MIN_GROUP_N)} (${n})`;
    return `${capitalize(METRIC_WORDS[m].describe(tagged.mean - other.mean))} (${n})`;
  });
  return { title, lines, label: `${title}: ${lines.join('. ')}.` };
}

/** What "Delete my notes" would remove, counted by kind so a single one reads "1 day", not "1 day or session". */
export function notesCountLine(state: NotesState): string {
  const days = Object.keys(state.days).length;
  const sessions = Object.keys(state.sessions).length;
  return `${plural(days, 'day', 'days')}, ${plural(sessions, 'session', 'sessions')} and ${plural(state.tags.length, 'tag', 'tags')} are in it now.`;
}

export const NOTES_LOCAL_NOTE =
  'Notes and tags are kept on this phone only. They are not sent anywhere, no score or plan reads them, and they are lost if the app is reinstalled. Turning this Trial off keeps them; only “Delete my notes” removes them.';
export const NOTES_COMPARE_NOTE = `A tag needs at least 5 tagged days before a figure is shown. Days are the last ${NOTES_DAYS}, not counting today; the sleep and heart figures are from the night after the day. This shows what happened, not what causes it.`;
export const DELETE_NOTES_CONFIRM = {
  title: 'Delete all your notes and tags?',
  message: 'Every note, tag and tagged day is removed from this phone. This cannot be undone, and nothing else in the app changes.',
  confirm: 'Delete my notes',
  cancel: 'Keep them',
} as const;
