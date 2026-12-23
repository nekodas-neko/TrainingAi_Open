import { readStored } from './damaged.ts';
import { z } from 'zod';
import { registerAccountCache } from '../../../core/account-caches.ts';
import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';
import { MOVED_TRIALS, TRIAL_IDS, TRIAL_JOINS, type MovedTrial, type TrialId, type TrialJoin } from '../registry.ts';

/**
 * What the hub keeps about each trial, on this phone and per account (the account's scoped store):
 * whether it is on, when it was last opened, the owner's Keep / Drop and a short note. Nothing here
 * is sent to the server.
 */
export const TRIALS_KEY = 'trials.v1';
export const NOTE_MAX = 500;

export type Verdict = 'keep' | 'drop';
export type TrialRecord = {
  on: boolean;
  /** The local date it was last opened, `yyyy-MM-dd`. */
  lastOpened: string | null;
  verdict: Verdict | null;
  note: string;
  /** Notes from the Trials this one joined, when together they are longer than a note may be. Read only. */
  earlier?: string;
  /** Joined from Trials that showed nothing outside their own screens: none does until this one is opened. */
  surfacesOff?: true;
  /**
   * Set only by a join: the Trial the weekly reminder belonged to was off, so the reminder is not planned although
   * the joined Trial is on. Switching the Trial, or setting the reminder again, clears it.
   */
  quiet?: true;
};
/**
 * Where the state holds the records of moved Trials that have a note or a Keep / Drop. A symbol: a spread keeps it,
 * and it is neither listed with the Trials nor written back, so the stored records are never rewritten.
 */
const MOVED = Symbol('moved trials');
export type TrialState = Record<TrialId, TrialRecord> & { [MOVED]?: Partial<Record<MovedTrial['id'], TrialRecord>> };

export const offTrial = (): TrialRecord => ({ on: false, lastOpened: null, verdict: null, note: '' });

export function defaultTrialState(): Record<TrialId, TrialRecord> {
  return Object.fromEntries(TRIAL_IDS.map((id) => [id, offTrial()])) as Record<TrialId, TrialRecord>;
}

const recordSchema = z
  .object({
  on: z.boolean().catch(false),
  lastOpened: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .catch(null),
  verdict: z.enum(['keep', 'drop']).nullable().catch(null),
  note: z.string().catch('').transform((text) => text.slice(0, NOTE_MAX)),
    earlier: z.string().optional().catch(undefined),
    surfacesOff: z.literal(true).optional().catch(undefined),
    quiet: z.literal(true).optional().catch(undefined),
  })
  .transform(({ earlier, surfacesOff, quiet, ...record }): TrialRecord => ({ ...record, ...(earlier ? { earlier } : {}), ...(surfacesOff ? { surfacesOff } : {}), ...(quiet ? { quiet } : {}) }));

const VERDICT_WORD: Record<Verdict, string> = { keep: 'Keep', drop: 'Drop' };

/**
 * What a joined Trial starts with, from what was kept about the Trials it replaces: on if any was on, the
 * latest last-opened day, the verdict they agree on, and their notes, each after its old name. When they
 * disagree on Keep or Drop, none is chosen and each line says which it was. Notes that do not fit in one
 * note are not cut: all of them go to `earlier`, which the card shows. Null when none of them was kept.
 */
export function carriedRecord(saved: Record<string, unknown>, join: TrialJoin): TrialRecord | null {
  const old = join.from.flatMap(({ id, name }) => {
    const parsed = recordSchema.safeParse(saved[id]);
    return parsed.success ? [{ id, name, record: parsed.data }] : [];
  });
  if (old.length === 0) return null;
  const verdicts = new Set(old.flatMap(({ record }) => (record.verdict ? [record.verdict] : [])));
  const disagree = verdicts.size > 1;
  const lines = old.flatMap(({ name, record }) => {
    const label = disagree && record.verdict ? `${name} (${VERDICT_WORD[record.verdict]})` : name;
    const note = [record.earlier, record.note].filter((text) => text?.trim()).join('\n');
    if (note) return [`${label}: ${note}`];
    return label === name ? [] : [label];
  });
  const notes = lines.join('\n');
  const fits = notes.length <= NOTE_MAX;
  const on = old.some(({ record }) => record.on);
  const quiet = on && old.some(({ id, record }) => id === join.quietFrom && !record.on);
  return {
    on,
    lastOpened: old.flatMap(({ record }) => record.lastOpened ?? []).sort().at(-1) ?? null,
    verdict: disagree ? null : ([...verdicts][0] ?? null),
    note: fits ? notes : '',
    ...(fits ? {} : { earlier: notes }),
    ...(join.surfaces && !join.surfaces.some((id) => recordSchema.safeParse(saved[id]).data?.on) ? { surfacesOff: true as const } : {}),
    ...(quiet ? { quiet: true as const } : {}),
  };
}

const jsonObject = (raw: string | null): Record<string, unknown> | null => {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

/**
 * Anything unreadable falls back to off: a damaged entry must never switch a trial on. A joined Trial with
 * nothing stored yet starts from the Trials it replaced, until the first write stores it.
 */
export function parseTrialState(raw: string | null, joins: readonly TrialJoin[] = TRIAL_JOINS): TrialState {
  const state: TrialState = defaultTrialState();
  const saved = jsonObject(raw);
  if (!saved) return state;
  for (const id of TRIAL_IDS) {
    const parsed = recordSchema.safeParse(saved[id]);
    if (parsed.success) state[id] = parsed.data;
  }
  const byId = state as Record<string, TrialRecord>;
  for (const join of joins) {
    if (join.into in saved) continue;
    const carried = carriedRecord(saved, join);
    if (carried) byId[join.into] = carried;
  }
  for (const { id } of MOVED_TRIALS) {
    const parsed = recordSchema.safeParse(saved[id]);
    if (parsed.success && (parsed.data.note.trim() || parsed.data.verdict)) state[MOVED] = { ...state[MOVED], [id]: parsed.data };
  }
  return state;
}

/** The moved Trials there is something kept about, in the list's order. */
export const movedNotes = (state: TrialState) =>
  MOVED_TRIALS.flatMap((trial) => {
    const record = state[MOVED]?.[trial.id];
    return record ? [{ ...trial, record }] : [];
  });

/** What "Trials notes on this phone only" counts: what a reset or sign-out would lose. */
export const trialNotesCount = (state: TrialState) =>
  TRIAL_IDS.filter((id) => state[id].note.trim() !== '' || !!state[id].earlier).length + movedNotes(state).length;

/**
 * What goes back into the store: the state, over every record already there under an id this app no longer
 * lists. A retired Trial's record is never removed, so one write both carries it over and keeps it.
 */
const serialised = (raw: string | null, state: TrialState) => JSON.stringify({ ...jsonObject(raw), ...state });

/** Ids that left the hub. Their records are expected in a stored value and are written back as they are. */
const RETIRED_IDS = new Set<string>([...TRIAL_JOINS.flatMap((join) => join.from.map((old) => old.id)), ...MOVED_TRIALS.map((trial) => trial.id)]);

/** A complete record, whatever its id: one from a later build, after a rollback. It is written back as it is. */
const isWholeRecord = (stored: unknown) =>
  !!stored && typeof stored === 'object' && ['on', 'lastOpened', 'verdict', 'note'].every((field) => Object.hasOwn(stored, field));

/** The stored entries as this app reads them. Anything else under a key it has never had is left out, so it gets a copy. */
function comparable(raw: string | null, state: TrialState) {
  const read = Object.entries(jsonObject(raw) ?? {}).flatMap(([id, stored]) => {
    if (Object.hasOwn(state, id)) return [[id, state[id as TrialId]]];
    return RETIRED_IDS.has(id) || isWholeRecord(stored) ? [[id, stored]] : [];
  });
  return JSON.stringify(Object.fromEntries(read));
}

async function readStoredTrials(storage: ScopedStorage): Promise<{ raw: string | null; state: TrialState }> {
  let raw: string | null = null;
  const state = await readStored(
    storage,
    TRIALS_KEY,
    (text) => parseTrialState((raw = text)),
    undefined,
    // Compared entry by entry with what is stored: an id the value has never had is not a loss, and would
    // otherwise spend a damaged-copy slot on the first read after every new Trial.
    (value) => comparable(raw, value),
  );
  return { raw, state };
}

/**
 * A storage failure throws (#4824): it is not "every Trial is off". A write that read the switches as all
 * off would store that over the real ones, so `updateTrial` stops here when the read fails.
 */
export async function readTrialState(storage: ScopedStorage): Promise<TrialState> {
  return (await readStoredTrials(storage)).state;
}

/** `readTrialState`, with a failure as null instead of a throw. */
export async function readTrialStateOrNull(storage: ScopedStorage): Promise<TrialState | null> {
  try {
    return await readTrialState(storage);
  } catch {
    return null;
  }
}

/** The trial's record with one change; the note is cut to `NOTE_MAX`. */
export function patched(record: TrialRecord, patch: Partial<TrialRecord>): TrialRecord {
  const { quiet, ...next } = { ...record, ...patch };
  // Switching the Trial is a choice of its own, so it ends a join's quiet.
  const kept = patch.on === undefined && quiet;
  return { ...next, note: next.note.slice(0, NOTE_MAX), ...(kept ? { quiet } : {}) };
}

// Writes go one after another, each reading what the last left, so two screens changing different
// trials (the hub's switch and a trial recording that it was opened) never overwrite each other.
let queue: Promise<unknown> = Promise.resolve();

/** Changes one trial's record on this phone and returns the whole state as saved. */
export function updateTrial(
  storage: ScopedStorage,
  id: TrialId,
  patch: Partial<TrialRecord>,
): Promise<TrialState> {
  const run = queue.then(async () => {
    const { raw, state } = await readStoredTrials(storage);
    const next = { ...state, [id]: patched(state[id], patch) };
    await storage.set(TRIALS_KEY, serialised(raw, next));
    return next;
  });
  queue = run.catch(() => undefined);
  return run;
}

/**
 * Like `updateTrial`, but a write that fails hands back what is really on the phone, so a screen that
 * showed the change at once can put its shown state back instead of looking saved. When the phone cannot
 * be read either, `state` is null and the screen keeps the switches it last read.
 */
export async function updateTrialOrRestore(
  storage: ScopedStorage,
  id: TrialId,
  patch: Partial<TrialRecord>,
): Promise<{ ok: true; state: TrialState } | { ok: false; state: TrialState | null }> {
  try {
    return { ok: true, state: await updateTrial(storage, id, patch) };
  } catch {
    return { ok: false, state: await readTrialStateOrNull(storage) };
  }
}

/**
 * Whether a note read back from the phone replaces the field's text: only before the person has typed.
 * Once they have, the field is theirs, so a write landing a moment behind never rewinds it.
 */
export const adoptSavedNote = (touched: boolean, draft: string, saved: string) =>
  !touched && saved !== draft;

/** Which account's saved state this is: one phone can hold several, and their trials never mix. */
export const trialsAccountKey = (origin: string, userId: string) => JSON.stringify([origin, userId]);

// The last state read or saved for each account, kept for this run of the app so a repeat visit paints
// from it at once instead of drawing a skeleton for one local read. A copy of what is on the phone,
// never a source: the read behind it replaces it.
const held = new Map<string, TrialState>();

/** What was last read or saved for this account in this run, or null on the first visit. */
export const heldTrialState = (accountKey: string | null): TrialState | null =>
  accountKey ? (held.get(accountKey) ?? null) : null;

// Screens that are open at once (the hub stays mounted under a Trial) each read the state for themselves. When
// one holds a newer state, the others are told, so the hub's "Last opened" is right after Back (#4768).
const listeners = new Set<(accountKey: string, state: TrialState) => void>();

export function holdTrialState(accountKey: string | null, state: TrialState) {
  if (!accountKey) return;
  held.set(accountKey, state);
  for (const listener of [...listeners]) listener(accountKey, state);
}

/** Calls `listener` with each state held for this account from now on. Returns the way to stop. */
export function subscribeTrialState(accountKey: string | null, listener: (state: TrialState) => void): () => void {
  const wrapped = (key: string, state: TrialState) => {
    if (key === accountKey) listener(state);
  };
  listeners.add(wrapped);
  return () => void listeners.delete(wrapped);
}

/** Forgets everything held; also cleared with the account's scope (#4803). */
export const clearHeldTrialState = registerAccountCache(() => held.clear());

export type TrialGate = 'loading' | 'on' | 'off' | 'failed';

/**
 * Whether a trial may show and read anything: only a trial read back as on. With nothing held and the read
 * of the switches failed, the gate is `failed`, not `loading`: a first visit never waits on a read that is over (#4827).
 */
export function trialGate(state: TrialState | null, id: TrialId, readFailed = false): TrialGate {
  if (!state) return readFailed ? 'failed' : 'loading';
  return state[id].on ? 'on' : 'off';
}

/** Whether the trial's screen may ask for data: only while on. Off, it reads the phone's saved copy at most. */
export const trialMayRead = (gate: TrialGate) => gate === 'on';

/** "Last opened 3 Dec", or that it has not been opened. */
export function lastOpenedLine(lastOpened: string | null, format: (date: string) => string): string {
  return lastOpened ? `Last opened ${format(lastOpened)}` : 'Not opened yet';
}

export type TrialView = 'off' | 'loading' | 'failed' | 'empty' | 'ready';

/**
 * What a trial's screen shows. Off shows nothing of the trial; a read still waiting shows a
 * placeholder; a read with nothing to show after it finished is a failure; data that holds nothing
 * to draw is an empty state with its own words. While the switch is still being read, a copy already
 * on the phone is shown (the request itself stays gated), so a repeat visit never flashes a skeleton.
 */
/** The "Couldn’t save that" line of a hub card: only the card whose change failed shows it. */
export const SAVE_FAILED_NOTE = 'Couldn’t save that. Your last change here was not saved on this phone. Try it again.';
export const saveFailedHere = (failedId: string | null, id: string) => failedId === id;

export function trialView(input: {
  gate: TrialGate;
  hasData: boolean;
  loading: boolean;
  empty: boolean;
}): TrialView {
  if (input.gate === 'off') return 'off';
  if (input.gate === 'failed' && !input.hasData) return 'failed';
  if (input.gate === 'loading' && !input.hasData) return 'loading';
  if (!input.hasData) return input.loading ? 'loading' : 'failed';
  return input.empty ? 'empty' : 'ready';
}

/**
 * Which trial's card says its change did not save, after one write settles. Writes settle in the order they
 * were made, so a later write that saves clears an earlier failure on the same trial: the card never says
 * "did not save" over a note that is stored.
 */
export function failedAfterWrite(current: TrialId | null, id: TrialId, ok: boolean): TrialId | null {
  if (!ok) return id;
  return current === id ? null : current;
}

/** A failed write, kept with the account it happened under so another account's card never shows it. */
export type FailedWrite = { accountKey: string | null; id: TrialId };

/** The trial whose card says its change did not save, for this account only. */
export const failedIdFor = (failed: FailedWrite | null, accountKey: string | null): TrialId | null =>
  failed && failed.accountKey === accountKey ? failed.id : null;

/** `failedAfterWrite` for a failure kept with its account. */
export function failedWriteAfter(current: FailedWrite | null, accountKey: string | null, id: TrialId, ok: boolean): FailedWrite | null {
  const next = failedAfterWrite(failedIdFor(current, accountKey), id, ok);
  return next === null ? (current && current.accountKey !== accountKey ? current : null) : { accountKey, id: next };
}

/**
 * #4743. Counts the writes made to each trial of each account, so a result that settles late (a failed
 * write does a second read before it answers) can tell it is no longer the newest and must not speak.
 */
export function createWriteTracker() {
  const latest = new Map<string, number>();
  const key = (accountKey: string | null, id: TrialId) => JSON.stringify([accountKey, id]);
  return {
    begin(accountKey: string | null, id: TrialId): number {
      const n = (latest.get(key(accountKey, id)) ?? 0) + 1;
      latest.set(key(accountKey, id), n);
      return n;
    },
    isNewest: (accountKey: string | null, id: TrialId, n: number) => latest.get(key(accountKey, id)) === n,
  };
}
export type WriteTracker = ReturnType<typeof createWriteTracker>;

/**
 * Writes one trial change and reports how it settled, but only if no newer write to the same trial has
 * been made since: an older result would put back an older state and a failure line over a note that is
 * stored. `begin` runs before the first await, so call order is write order. Returns whether it reported.
 */
export async function writeTrialChange(
  tracker: WriteTracker,
  storage: ScopedStorage,
  accountKey: string | null,
  id: TrialId,
  patch: Partial<TrialRecord>,
  onSettled: (saved: { ok: boolean; state: TrialState | null }) => void,
): Promise<boolean> {
  const n = tracker.begin(accountKey, id);
  const saved = await updateTrialOrRestore(storage, id, patch);
  if (!tracker.isNewest(accountKey, id, n)) return false;
  onSettled(saved);
  return true;
}
