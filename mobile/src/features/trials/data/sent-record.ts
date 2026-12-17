import { z } from 'zod';
import { AssignProgramBodySchema, type AssignProgramBody } from '@trainingai/shared/validation/trainer';
import { plural } from '@trainingai/shared/format/plural';
import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';
import { readStored } from './damaged.ts';

/**
 * What I sent, and what changed since (#4876). Each time a send is answered with a success, the phone keeps the exact
 * body that was sent: at most 3 per person, and never one over the route's size limit. It is the trainer's own
 * authored program text and holds nothing of the trainee. A send that was refused or got no answer is not recorded.
 * The comparison is with the trainer's own current version, by position and name. It says what was sent, never what
 * the trainee has now: they can change their copy and the trainer cannot read it.
 */
export const SENT_RECORD_KEY = 'trials.sent-record.v1';
export const SENT_PER_PERSON = 3;
/** The route's own limit on a body (`MAX_BODY_BYTES` in the assign route). */
export const BODY_MAX_BYTES = 256 * 1024;

export type SentEntry = {
  /** When the send was answered, an ISO instant. */
  at: string;
  /** The trainer's own program it was built from. */
  programId: string;
  /** Exactly what was sent. */
  body: AssignProgramBody;
};
/** By the relationship's id (see the notes), newest send first. */
export type RecordState = Record<string, SentEntry[]>;
export const emptyRecord = (): RecordState => ({});

/** The size the route measures: the body as JSON, in UTF-8 bytes. */
export function bodyBytes(body: unknown): number {
  const text = JSON.stringify(body);
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i += 1;
    } else bytes += 3;
  }
  return bytes;
}

const entrySchema = z.object({
  at: z.string().refine((text) => !Number.isNaN(Date.parse(text))),
  programId: z.string().min(1).max(200),
  body: AssignProgramBodySchema,
});

/** What is on the phone; a damaged entry is dropped alone, and a body over the limit is never kept. */
export function parseRecord(raw: string | null): RecordState {
  if (!raw) return emptyRecord();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return emptyRecord();
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return emptyRecord();
  const out: RecordState = {};
  for (const [id, list] of Object.entries(parsed)) {
    if (!z.uuid().safeParse(id).success || !Array.isArray(list)) continue;
    const kept: SentEntry[] = [];
    for (const item of list) {
      const entry = entrySchema.safeParse(item);
      if (entry.success && bodyBytes(entry.data.body) <= BODY_MAX_BYTES) kept.push(entry.data);
    }
    if (kept.length > 0) out[id] = kept.slice(0, SENT_PER_PERSON);
  }
  return out;
}

/** A storage failure, or a value that does not parse, throws: it is not "nothing sent". The caller never writes over the key. */
export const readRecord = (storage: ScopedStorage): Promise<RecordState> =>
  readStored(storage, SENT_RECORD_KEY, parseRecord, undefined, (value) => JSON.stringify(value));
export const saveRecord = (storage: ScopedStorage, state: RecordState) => storage.set(SENT_RECORD_KEY, JSON.stringify(state));

/** The record with one more send, newest first and at most 3 per person. The same object when the body is over the limit. */
export function withSend(state: RecordState, relationshipId: string, entry: SentEntry): RecordState {
  if (bodyBytes(entry.body) > BODY_MAX_BYTES) return state;
  return { ...state, [relationshipId]: [entry, ...(state[relationshipId] ?? [])].slice(0, SENT_PER_PERSON) };
}

/** The record without anyone who is no longer accepted. The same object when nobody is. */
export function pruneRecord(state: RecordState, accepted: ReadonlySet<string>): RecordState {
  const gone = Object.keys(state).filter((id) => !accepted.has(id));
  if (gone.length === 0) return state;
  const next = { ...state };
  for (const id of gone) delete next[id];
  return next;
}

export type BodyChange = {
  renamedTo: string | null;
  sessionsAdded: number;
  sessionsRemoved: number;
  /** One entry per session that sits at the same position in both and has another name. */
  renamedSessions: { position: number; from: string; to: string }[];
  exercisesAdded: number;
  exercisesRemoved: number;
};

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * What differs between what was sent and the trainer's current version. Sessions are matched by position; a session
 * at the same position with another name is renamed. Within matched sessions, an exercise name present in one and
 * not the other (counted one for one, so two of the same name are two) is added or removed. A session that exists
 * in only one version is added or removed whole, and its exercises are not counted again.
 */
export function compareBodies(sent: AssignProgramBody, now: AssignProgramBody): BodyChange {
  const before = sent.program.sessions;
  const after = now.program.sessions;
  const shared = Math.min(before.length, after.length);
  const renamedSessions: BodyChange['renamedSessions'] = [];
  let exercisesAdded = 0;
  let exercisesRemoved = 0;
  for (let at = 0; at < shared; at += 1) {
    const a = before[at]!;
    const b = after[at]!;
    if (!same(a.name, b.name)) renamedSessions.push({ position: at + 1, from: a.name, to: b.name });
    const left = a.exercises.map((e) => e.exerciseName.trim().toLowerCase());
    for (const exercise of b.exercises) {
      const key = exercise.exerciseName.trim().toLowerCase();
      const found = left.indexOf(key);
      if (found === -1) exercisesAdded += 1;
      else left.splice(found, 1);
    }
    exercisesRemoved += left.length;
  }
  return {
    renamedTo: same(sent.program.name, now.program.name) ? null : now.program.name,
    sessionsAdded: Math.max(0, after.length - before.length),
    sessionsRemoved: Math.max(0, before.length - after.length),
    renamedSessions,
    exercisesAdded,
    exercisesRemoved,
  };
}

/** "2 exercises added, 1 removed, session 3 renamed", or that nothing differs. */
export function changeLine(change: BodyChange): string {
  const parts: string[] = [];
  if (change.exercisesAdded > 0) parts.push(`${plural(change.exercisesAdded, 'exercise', 'exercises')} added`);
  if (change.exercisesRemoved > 0) parts.push(`${change.exercisesRemoved} removed`);
  if (change.sessionsAdded > 0) parts.push(`${plural(change.sessionsAdded, 'session', 'sessions')} added`);
  if (change.sessionsRemoved > 0) parts.push(`${plural(change.sessionsRemoved, 'session', 'sessions')} removed`);
  for (const renamed of change.renamedSessions) parts.push(`session ${renamed.position} renamed`);
  if (change.renamedTo) parts.push(`program renamed to ${change.renamedTo}`);
  return parts.length === 0 ? 'Your version is the same as what you sent.' : `Since then in your version: ${parts.join(', ')}.`;
}

export const SENT_RECORD_NOTE =
  'This is what you sent, not what they have now: they can change their copy and you cannot read it. To send the new version, send it again under a new name.';
export const SENT_LOCAL_NOTE =
  'The programs you sent are kept on this phone only, up to 3 per person, and nobody else sees them. They are lost if the app is reinstalled. Turning this Trial off keeps them; “Delete what I kept” removes them.';
export const NOTHING_KEPT_NOTE = 'Nothing sent since this Trial was switched on. Each program you send from now on is kept here.';
export const DELETE_RECORD_CONFIRM = 'Delete every program kept here? This cannot be undone. Nothing in anyone’s account changes.';
