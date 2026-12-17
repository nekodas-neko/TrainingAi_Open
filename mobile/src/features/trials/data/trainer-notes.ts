import { z } from 'zod';
import { daysBetweenDateStrs, formatDateDisplay } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';
import { readStored } from './damaged.ts';
import type { TrainerRelationshipRow } from './trainer-models.ts';

/**
 * Trainee notes (#4876): per person you train, your own note and an optional "review on" date. It is the
 * trainer's own text, kept on this phone under the account's key and never sent anywhere; the trainee cannot
 * see it. Nothing about the trainee is read. A person's entry goes when that relationship is no longer accepted.
 * There is no sorting by date, no reminder and no "overdue".
 */
export const TRAINER_NOTES_KEY = 'trials.trainer-notes.v1';
export const NOTE_MAX_CHARS = 1000;

export type PersonNote = { note: string; reviewOn: string | null };
/** By the relationship's id, not the person's: a later new acceptance of the same person is a new relationship and starts empty. */
export type NotesState = Record<string, PersonNote>;
export const emptyNotes = (): NotesState => ({});

const isDay = (text: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
};

const entrySchema = z.object({
  note: z.string().catch('').transform((text) => text.slice(0, NOTE_MAX_CHARS)),
  reviewOn: z.string().refine(isDay).nullable().catch(null),
});

/** An entry with no words and no date holds nothing. */
const isBlank = (entry: PersonNote) => entry.note.trim() === '' && entry.reviewOn === null;

/** What is on the phone; a damaged entry is dropped alone, so one bad person never takes the others' notes with it. */
export function parseNotes(raw: string | null): NotesState {
  if (!raw) return emptyNotes();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return emptyNotes();
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return emptyNotes();
  const out: NotesState = {};
  for (const [id, value] of Object.entries(parsed)) {
    if (!z.uuid().safeParse(id).success) continue;
    const entry = entrySchema.safeParse(value);
    if (entry.success && !isBlank(entry.data)) out[id] = entry.data;
  }
  return out;
}

/** A storage failure, or a value that does not parse, throws: it is not "no notes". The caller never writes over the key. */
export const readNotes = (storage: ScopedStorage): Promise<NotesState> =>
  readStored(storage, TRAINER_NOTES_KEY, parseNotes, undefined, (value) => JSON.stringify(value));
export const saveNotes = (storage: ScopedStorage, state: NotesState) => storage.set(TRAINER_NOTES_KEY, JSON.stringify(state));

/** The state with one person's note or date changed; an entry left with neither is removed. */
export function withPersonNote(state: NotesState, relationshipId: string, patch: Partial<PersonNote>): NotesState {
  const next = { ...state };
  const entry: PersonNote = { note: state[relationshipId]?.note ?? '', reviewOn: state[relationshipId]?.reviewOn ?? null, ...patch };
  if (isBlank(entry)) delete next[relationshipId];
  else next[relationshipId] = { note: entry.note.slice(0, NOTE_MAX_CHARS), reviewOn: entry.reviewOn };
  return next;
}

/** The ids of the relationships you train people through now. */
export const acceptedRelationshipIds = (trainees: readonly Pick<TrainerRelationshipRow, 'id'>[]) => new Set(trainees.map((row) => row.id));

/** The notes with every person who is no longer accepted taken out. The same object when nobody is. */
export function pruneNotes(state: NotesState, accepted: ReadonlySet<string>): NotesState {
  const gone = Object.keys(state).filter((id) => !accepted.has(id));
  if (gone.length === 0) return state;
  const next = { ...state };
  for (const id of gone) delete next[id];
  return next;
}

/**
 * "Review on 3 Feb, in 12 days". By local date: the days between two calendar dates, so a clock change never moves
 * a day. A day that has passed says how long ago. It is a date the trainer chose and says nothing more.
 */
export function reviewLine(reviewOn: string, today: string): string {
  const days = daysBetweenDateStrs(today, reviewOn);
  const when = days === 0 ? 'today' : days === 1 ? 'tomorrow' : days === -1 ? 'yesterday' : days > 0 ? `in ${plural(days, 'day', 'days')}` : `${plural(-days, 'day', 'days')} ago`;
  return `${days < 0 ? 'Review was on' : 'Review on'} ${formatDateDisplay(reviewOn, 'short')}, ${when}`;
}

export const NOTES_LOCAL_NOTE =
  'Your notes are kept on this phone only. The person you train never sees them, nothing is sent anywhere, and they are lost if the app is reinstalled. Turning this Trial off keeps them; “Delete my notes” removes them.';
export const NOTES_PAGE_NOTE =
  'Your own words about each person you train, and a day to come back to it if you want one. It is not sorted and it sends no reminder. Nothing about how they train is read.';
export const NO_TRAINEES_NOTE = 'You are not training anyone yet, so there is nobody to keep notes on.';
export const DELETE_NOTES_CONFIRM = 'Delete every note and review date you wrote here? This cannot be undone.';
