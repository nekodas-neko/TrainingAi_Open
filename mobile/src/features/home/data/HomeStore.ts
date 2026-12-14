import { z } from 'zod';
import { MoodFieldsSchema, type MoodFields } from '@trainingai/shared/validation/mood-log';
import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';
import { RefreshPolicy } from '../../../core/sync/RefreshPolicy.ts';
import type { AccountConnection } from '../../account/session.ts';
import { isAuthRefusal, isRejectedForGood } from '../../account/api/client.ts';
import { readPushAnswer } from '../../../core/sync/push-answer.ts';
import { supersededOnRetry } from '../../../core/sync/retry-rule.ts';
import {
  addNotice,
  ChangeRefused,
  countRefusal,
  deadLettered,
  failedItem,
  noticesSchema,
  rejectionSchema,
  replacedNotice,
  type FailedItem,
  type RetryState,
} from '../../../core/sync/set-aside.ts';
import { nextToSend, refusalBefore } from '../../../core/sync/send-order.ts';
import {
  isolateUnreadable,
  unreadableItems,
  unreadableSchema,
  type Unreadable,
} from '../../../core/sync/unreadable.ts';
import { isCalendarDate } from '@trainingai/shared/date-utils';
import { dropSharedRead, sharedGet } from '../../../core/sync/SharedRead.ts';
import { moodSchema, preferencesSchema, type HomePreferences, type Mood } from './models.ts';
import { failureNotice, reportError } from '../../../core/reporting/index.ts';
import { rememberAnswered, sameWalks, type DetectedWalk } from './detected-walks.ts';

const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(isCalendarDate);
// The server's refusals of a queued change (#4720): counted with a back-off, then set aside at
// MAX_MUTATION_ATTEMPTS. The change stays queued and shown until Retry or Discard in Sync health.
const refused = { rejected: rejectionSchema.optional() };
export const operationSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('mood'),
    id: z.uuid(),
    date: dateSchema,
    payload: MoodFieldsSchema,
    /** A count kept by a build before `rejected`; read as the refusals so far (refusalBefore). */
    attempts: z.number().int().positive().optional(),
    ...refused,
  }),
  z.object({ kind: z.literal('preferences'), id: z.uuid(), payload: preferencesSchema, ...refused }),
  z.object({
    kind: z.literal('rest'),
    id: z.uuid(),
    date: dateSchema,
    resting: z.boolean(),
    ...refused,
  }),
  z.object({ kind: z.literal('goal-review'), id: z.uuid(), ...refused }),
]);
// Changes about the same thing stay in order when one is held back; the rest go ahead.
const sameSubject = (earlier: Operation, later: Operation) =>
  earlier.kind === later.kind &&
  (!('date' in earlier) || !('date' in later) || earlier.date === later.date);
// How each kind of change names the row it sets, one entry per kind, never inferred: `fields` is
// the preference fields it carries, `date` the day it is about, `none` a change that sets no value
// (a goal-review postpone) and so is never replaced.
export const HOME_ROW_KEYS: Record<Operation['kind'], 'fields' | 'date' | 'none'> = {
  preferences: 'fields',
  mood: 'date',
  rest: 'date',
  'goal-review': 'none',
};
// Whether `older` sets the same thing as `newer`: a preference field, or a day's mood or rest choice.
export function sharesKey(older: Operation, newer: Operation) {
  if (older.kind !== newer.kind) {
    return false;
  }
  if (older.kind === 'preferences' && newer.kind === 'preferences') {
    return Object.keys(older.payload).some((field) => field in newer.payload);
  }
  return HOME_ROW_KEYS[older.kind] === 'date' && 'date' in older && 'date' in newer && older.date === newer.date;
}
// A set-aside preference change that a newer one replaces only in part keeps the fields it set that
// the newer one did not, still listed in Sync health under the same label. So the notice says
// "partly", never that the whole change was replaced (#4736). Names the kind, never a value.
const PARTLY_REPLACED_NOTICE =
  'An older preference change was partly replaced by a newer entry. The fields the newer one did not set are still kept.';
const entryName = (op: Operation) =>
  op.kind === 'mood'
    ? 'mood entry'
    : op.kind === 'rest'
      ? 'rest-day choice'
      : op.kind === 'preferences'
        ? 'preference change'
        : 'change';
// The queue with the set-aside changes that `newer` makes obsolete taken out, and the notice to
// show for them. A preference change that also sets other fields keeps those and loses only the
// shared ones. Retrying an obsolete change would put its older value over the newer one.
function withoutReplaced(
  operations: Operation[],
  newer: Operation,
  notices: string[],
  isEarlier: (op: Operation) => boolean,
): { operations: Operation[]; setAside: string[] } {
  let setAside = notices;
  const kept: Operation[] = [];
  for (const op of operations) {
    if (op.id === newer.id || !isEarlier(op) || !deadLettered(op) || !sharesKey(op, newer)) {
      kept.push(op);
      continue;
    }
    let rest: Record<string, unknown> = {};
    if (op.kind === 'preferences' && newer.kind === 'preferences') {
      rest = Object.fromEntries(
        Object.entries(op.payload).filter(([field]) => !(field in newer.payload)),
      );
    }
    setAside = addNotice(
      setAside,
      Object.keys(rest).length ? PARTLY_REPLACED_NOTICE : replacedNotice(entryName(op)),
    );
    if (op.kind === 'preferences' && Object.keys(rest).length) {
      kept.push({ ...op, payload: rest });
    }
  }
  return { operations: kept, setAside };
}
const diskSchema = z.object({
  version: z.literal(1),
  origin: z.string(),
  userId: z.string(),
  moods: z.record(z.string(), moodSchema.nullable()),
  preferences: preferencesSchema,
  operations: z.array(operationSchema),
  savedAt: z.record(z.string(), z.number()),
  restDays: z.record(z.string(), z.boolean()).default({}),
  markers: z.record(z.string(), z.boolean()).default({}),
  setAside: noticesSchema,
  // #4725: queued changes that stopped parsing, kept as stored (core/sync/unreadable.ts).
  unreadable: z.array(unreadableSchema).default([]),
  answeredWalks: z.array(z.number()).default([]),
  offeredWalks: z
    .array(
      z.object({
        startMs: z.number().finite(),
        endMs: z.number().finite(),
        durationMin: z.number().finite(),
      }),
    )
    .default([]),
});
type Operation = z.infer<typeof operationSchema>;
export type HomeChange = Operation['kind'];
export type HomeState = {
  ready: boolean;
  denied: boolean;
  moods: Record<string, Mood | null>;
  preferences: HomePreferences;
  operations: Operation[];
  savedAt: Record<string, number>;
  loading: string[];
  errors: Record<string, string>;
  syncing: boolean;
  error: string | null;
  restDays: Record<string, boolean>;
  markers: Record<string, boolean>;
  /** The set-aside notice, kept on disk until the person has seen it (acknowledgeSetAside). */
  setAside: string[];
  /** Queued changes this version cannot read, kept as stored and listed in Sync health. */
  unreadable: Unreadable[];
  /** Start times of detected walks the person saved or dismissed, kept three days (#3625). */
  answeredWalks: number[];
  /** Today's detected walks as last offered, held until answered as the current app does (#3625). */
  offeredWalks: DetectedWalk[];
};
export const emptyHome: HomeState = {
  ready: false,
  denied: false,
  moods: {},
  preferences: {},
  operations: [],
  savedAt: {},
  loading: [],
  errors: {},
  syncing: false,
  error: null,
  restDays: {},
  markers: {},
  setAside: [],
  unreadable: [],
  answeredWalks: [],
  offeredWalks: [],
};
function sameFields(actual: Record<string, unknown>, expected: Record<string, unknown>) {
  return Object.entries(expected).every(
    ([key, value]) => JSON.stringify(actual[key]) === JSON.stringify(value),
  );
}
export class HomeStore {
  private current = emptyHome;
  private listeners = new Set<() => void>();
  private initializing: Promise<void> | null = null;
  private writes: Promise<unknown> = Promise.resolve();
  // Writes begun and not yet settled. An enqueue publishes only after its write, so while this is
  // above zero a queue that looks empty may be about to fill (#4356).
  private unsettled = 0;
  private flushing: Promise<void> | null = null;
  private confirmedKinds = new Set<HomeChange>();
  private requests = new Map<string, Promise<void>>();
  private policies = new Map<string, RefreshPolicy>();
  private generation = 0;
  private revision = 0;
  private denialRevision = 0;
  constructor(
    private storage: ScopedStorage,
    readonly connection: AccountConnection,
    private uuid: () => string,
    private changed: (kind: HomeChange) => void = () => {},
    private now = Date.now,
  ) {}
  getSnapshot = () => this.current;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  cancel() {
    this.generation++;
  }
  private publish(patch: Partial<HomeState>) {
    this.current = { ...this.current, ...patch };
    this.listeners.forEach((listener) => listener());
  }
  initialize() {
    if (!this.initializing) {
      const generation = this.generation;
      this.initializing = (async () => {
        try {
          const raw = await this.storage.get('home.v1');
          // One queued change that no longer parses is set aside on its own; the rest open (#4725).
          const saved = raw
            ? diskSchema.parse(
                isolateUnreadable(JSON.parse(raw), { operations: operationSchema }, this.now()).value,
              )
            : null;
          if (
            saved &&
            (saved.origin !== this.connection.origin || saved.userId !== this.connection.userId)
          ) {
            throw new Error('Wrong account cache.');
          }
          if (generation === this.generation) {
            this.publish({ ...(saved ?? {}), ready: true, error: null });
          }
        } catch (failure) {
          if (generation === this.generation) {
            this.publish({
              error: failureNotice(
                'Could not open your saved Home data. Close and reopen the app to retry.',
                failure,
              ),
            });
          }
        }
      })();
    }
    return this.initializing;
  }
  private write(update: (state: HomeState) => Partial<HomeState>) {
    const generation = this.generation;
    this.unsettled++;
    const work = this.writes.then(async () => {
      if (generation !== this.generation || !this.current.ready) {
        return;
      }
      const patch = update(this.current);
      const next = { ...this.current, ...patch };
      await this.storage.set(
        'home.v1',
        JSON.stringify(
          diskSchema.parse({
            ...next,
            version: 1,
            origin: this.connection.origin,
            userId: this.connection.userId,
          }),
        ),
      );
      if (generation === this.generation) {
        this.publish(patch);
      }
    }).finally(() => {
      this.unsettled--;
    });
    this.writes = work.catch(() => {});
    return work;
  }
  private guard() {
    if (!this.current.ready || this.current.denied) {
      throw new Error('Check your account before saving.');
    }
  }
  async saveMood(date: string, fields: MoodFields) {
    this.guard();
    const payload = MoodFieldsSchema.parse(fields);
    const op = operationSchema.parse({ kind: 'mood', date, id: this.uuid(), payload });
    const mood = moodSchema.parse({
      ...payload,
      id: op.id,
      userId: this.connection.userId,
      logDate: date,
    });
    await this.write((state) => ({
      moods: { ...state.moods, [date]: mood },
      operations: [...state.operations, op],
      error: null,
    }));
    this.revision++;
    this.changed('mood');
    void this.sync();
  }
  async savePreferences(patch: HomePreferences) {
    this.guard();
    const payload = preferencesSchema.parse(patch);
    const op = operationSchema.parse({ kind: 'preferences', id: this.uuid(), payload });
    await this.write((state) => ({
      preferences: { ...state.preferences, ...payload },
      operations: [...state.operations, op],
      error: null,
    }));
    this.revision++;
    void this.sync();
  }
  async chooseRestDay(date: string, resting: boolean) {
    this.guard();
    const op = operationSchema.parse({ kind: 'rest', id: this.uuid(), date, resting });
    await this.write((state) => ({
      restDays: { ...state.restDays, [date]: resting },
      operations: [...state.operations, op],
      error: null,
    }));
    this.revision++;
    this.changed('rest');
    void this.sync();
  }
  async mark(key: string, marked = true) {
    this.guard();
    await this.write((state) => ({ markers: { ...state.markers, [key]: marked } }));
  }
  /**
   * Sets `key` and removes every other marker that starts with `prefix`, so a per-day marker does not
   * pile up. `marked = false` takes `key` back out entirely.
   */
  async markOnly(prefix: string, key: string, marked = true) {
    this.guard();
    await this.write((state) => {
      const markers = Object.fromEntries(
        Object.entries(state.markers).filter(([k]) => !k.startsWith(prefix) && k !== key),
      );
      return { markers: marked ? { ...markers, [key]: true } : markers };
    });
  }
  /** A detected walk was saved or dismissed; `answered = false` takes it back (an undone dismissal). */
  async answerWalk(startMs: number, answered = true) {
    this.guard();
    await this.write((state) => ({
      answeredWalks: answered
        ? rememberAnswered(state.answeredWalks, startMs, this.now())
        : state.answeredWalks.filter((t) => t !== startMs),
    }));
  }
  /** Remembers today's offered walks (`offeredToday`); nothing is written while they are unchanged. */
  async holdWalks(walks: readonly DetectedWalk[]) {
    if (!this.current.ready || this.current.denied || sameWalks(walks, this.current.offeredWalks)) {
      return;
    }
    await this.write((state) =>
      sameWalks(walks, state.offeredWalks) ? {} : { offeredWalks: walks.map((walk) => ({ ...walk })) },
    );
  }
  async postponeGoals(date: string) {
    this.guard();
    const op = operationSchema.parse({ kind: 'goal-review', id: this.uuid() });
    await this.write((state) => ({
      markers: { ...state.markers, [`goals:${date}`]: true },
      operations: [...state.operations, op],
    }));
    void this.sync();
  }
  /**
   * Takes back a postpone (its undo). A still-queued `goal-review` op is dropped with the marker;
   * one already sent stands, because the server has no way to un-touch a review date. The op at the
   * head of the queue may be in flight, so only the ones behind it are dropped.
   */
  async cancelGoalsPostpone(date: string) {
    this.guard();
    await this.write((state) => {
      const head = this.flushing ? state.operations[0]?.id : undefined;
      return {
        markers: { ...state.markers, [`goals:${date}`]: false },
        operations: state.operations.filter((op) => op.kind !== 'goal-review' || op.id === head),
      };
    });
  }
  refresh(kind: 'preferences' | 'mood', date: string, manual = false): Promise<void> {
    const key = kind === 'preferences' ? kind : `${kind}:${date}`;
    const active = this.requests.get(key);
    if (active) {
      return manual ? active.then(() => this.refresh(kind, date, true)) : active;
    }
    const generation = this.generation;
    const work = (async () => {
      await this.initialize();
      if (!this.current.ready || generation !== this.generation) {
        return;
      }
      let policy = this.policies.get(key);
      if (!policy) {
        policy = new RefreshPolicy(this.now, 300_000);
        if (this.current.savedAt[key]) {
          policy.succeeded(this.current.savedAt[key]);
        }
        this.policies.set(key, policy);
      }
      if (!manual && !policy.shouldRefresh()) {
        return;
      }
      const revision = this.revision;
      const denialRevision = this.denialRevision;
      this.publish({ loading: [...this.current.loading, key] });
      try {
        const response =
          kind === 'mood'
            ? moodSchema.nullable().parse(await this.connection.get('/api/mood', { date }))
            : preferencesSchema.parse(await sharedGet(this.connection, '/api/user/preferences', 0));
        if (
          kind === 'mood' &&
          response &&
          ((response as Mood).userId !== this.connection.userId ||
            (response as Mood).logDate.replace(/\//g, '-') !== date)
        ) {
          throw new Error('Wrong account or day response.');
        }
        if (generation !== this.generation || revision !== this.revision) {
          return;
        }
        await this.write((state) => ({
          ...(kind === 'mood'
            ? {
                moods: {
                  ...state.moods,
                  [date]: state.operations.some((op) => op.kind === 'mood' && op.date === date)
                    ? state.moods[date]
                    : (response as Mood | null),
                },
              }
            : {
                preferences: Object.assign(
                  {},
                  response,
                  ...state.operations.flatMap((op) =>
                    op.kind === 'preferences' && !deadLettered(op) ? [op.payload] : [],
                  ),
                ),
              }),
          savedAt: { ...state.savedAt, [key]: this.now() },
          errors: Object.fromEntries(Object.entries(state.errors).filter(([k]) => k !== key)),
          denied: denialRevision !== this.denialRevision || (this.current.denied && !manual),
        }));
        policy.succeeded();
      } catch (cause) {
        if (generation === this.generation) {
          policy.failed();
          const denied = isAuthRefusal(cause);
          if (denied) {
            this.denialRevision++;
          }
          this.publish({
            denied: this.current.denied || denied,
            errors: {
              ...this.current.errors,
              [key]: failureNotice(
                `Could not refresh ${kind === 'mood' ? 'exercise readiness' : 'Home preferences'}. Saved data has been kept.`,
                cause,
              ),
            },
          });
        }
      } finally {
        if (generation === this.generation) {
          this.publish({ loading: this.current.loading.filter((k) => k !== key) });
        }
      }
    })();
    this.requests.set(key, work);
    void work.finally(() => this.requests.delete(key));
    return work;
  }
  // Sync health: the changes set aside, and Retry / Discard for one of them.
  failed(): FailedItem[] {
    return [
      ...this.current.operations
        .filter((op) => deadLettered(op))
        .map((op) =>
          failedItem(
            'home',
            op.id,
            op.kind === 'mood' ? 'mood_logs' : op.kind,
            'date' in op ? op.date : '',
            op.rejected!,
          ),
        ),
      ...unreadableItems('home', this.current.unreadable),
    ];
  }
  retryState(id: string): RetryState {
    if (this.current.unreadable.some((entry) => entry.id === id)) {
      return 'failing';
    }
    const op = this.current.operations.find((x) => x.id === id);
    return !op ? 'synced' : op.rejected ? 'failing' : 'waiting';
  }
  async retryRejected(id: string) {
    await this.write((state) => {
      // A later live change sets the same thing (queued, or going up now): sending this older one
      // after it would put the older value over the newer. Drop it and say so.
      const target = supersededOnRetry(state.operations, id, sharesKey);
      if (target) {
        const at = state.operations.indexOf(target);
        const newer = state.operations
          .slice(at + 1)
          .find((op) => !deadLettered(op) && sharesKey(target, op))!;
        const rest =
          target.kind === 'preferences' && newer.kind === 'preferences'
            ? Object.fromEntries(
                Object.entries(target.payload).filter(([field]) => !(field in newer.payload)),
              )
            : {};
        return {
          operations: state.operations.flatMap((op) =>
            op.id !== id
              ? [op]
              : target.kind === 'preferences' && Object.keys(rest).length
                ? [{ ...target, payload: rest }]
                : [],
          ),
          setAside: addNotice(
            state.setAside,
            Object.keys(rest).length ? PARTLY_REPLACED_NOTICE : replacedNotice(entryName(target)),
          ),
        };
      }
      return {
        operations: state.operations.map((op) =>
          op.id === id && deadLettered(op) ? { ...op, rejected: undefined, attempts: undefined } : op,
        ),
      };
    });
    await this.sync();
  }
  // Discard: the change leaves the queue and the value this phone held for it goes, so the
  // server's copy shows again on the next read.
  // `unreadable` says the item is a raw record that could not be read: only that record goes.
  async discardRejected(id: string, unreadable = false) {
    if (unreadable) {
      await this.write((state) => ({
        unreadable: state.unreadable.filter((entry) => entry.id !== id),
      }));
      return;
    }
    const op = this.current.operations.find((x) => x.id === id && deadLettered(x));
    if (!op) {
      return;
    }
    this.revision++;
    await this.write((state) => {
      const { [op.kind === 'mood' && 'date' in op ? op.date : '']: _mood, ...moods } = state.moods;
      const { [op.kind === 'rest' ? op.date : '']: _rest, ...restDays } = state.restDays;
      return {
        operations: state.operations.filter((x) => x.id !== id),
        ...(op.kind === 'mood' && state.moods[op.date]?.id === op.id ? { moods } : {}),
        // Another rest change for that date, queued or in flight, still stands for the screen.
        ...(op.kind === 'rest' &&
        !state.operations.some((x) => x.id !== id && x.kind === 'rest' && x.date === op.date)
          ? { restDays }
          : {}),
        // A preference refresh puts the server's values back; drop the discarded fields now.
        ...(op.kind === 'preferences'
          ? {
              preferences: Object.fromEntries(
                Object.entries(state.preferences).filter(
                  ([field]) => !(field in op.payload) || state.operations.some(
                    (x) => x.id !== id && x.kind === 'preferences' && field in x.payload,
                  ),
                ),
              ),
            }
          : {}),
        // Ask for the server's copy afresh.
        savedAt: Object.fromEntries(
          Object.entries(state.savedAt).filter(
            ([key]) => key !== 'preferences' && !key.startsWith('mood:'),
          ),
        ),
      };
    });
    this.policies.clear();
    this.changed(op.kind);
  }
  /** The person has seen the set-aside notice; it no longer comes back after a sync or a restart. */
  async acknowledgeSetAside() {
    if (!this.current.setAside.length) {
      return;
    }
    await this.write(() => ({
      setAside: [],
    }));
  }
  sync(): Promise<void> {
    if (this.flushing) {
      return this.flushing;
    }
    // Loaded, nothing queued and no error to clear: a sync would only publish "syncing" twice.
    if (
      this.current.ready &&
      !this.current.error &&
      !this.current.operations.some((op) => !deadLettered(op))
    ) {
      // A write still in flight may be the change about to be queued: wait for it, then decide.
      return this.unsettled ? this.writes.then(() => this.sync()) : Promise.resolve();
    }
    const generation = this.generation;
    this.flushing = (async () => {
      await this.initialize();
      if (!this.current.ready || this.current.denied || generation !== this.generation) {
        return;
      }
      this.publish({ syncing: true });
      try {
        let waiting: string | null = null;
        while (generation === this.generation) {
          const op = nextToSend(this.current.operations, this.now(), sameSubject);
          if (!op) {
            break;
          }
          let accepted = true;
          try {
            if (op.kind === 'mood') {
              const result = z
                .object({ processed: z.number(), errors: z.array(z.unknown()).optional() })
                .parse(
                  await this.connection.post('/api/sync/push', {
                    mutations: [
                      {
                        id: op.id,
                        domain: 'mood_logs',
                        date: op.date,
                        payload: op.payload,
                      },
                    ],
                  }),
                );
              const verdict = readPushAnswer(
                { id: op.id, domain: 'mood_logs', date: op.date, attempts: refusalBefore(op)?.attempts },
                result,
              );
              if (verdict.kind === 'hold') {
                throw new Error(verdict.error);
              }
              if (verdict.kind === 'refused') {
                throw new ChangeRefused(verdict.error);
              }
              const row = moodSchema
                .nullable()
                .parse(await this.connection.get('/api/mood', { date: op.date }));
              if (
                !row ||
                row.userId !== this.connection.userId ||
                row.logDate !== op.date ||
                !sameFields(
                  row,
                  Object.fromEntries(
                    Object.entries(op.payload).filter(([key]) => key !== 'suggestedSoreMuscles'),
                  ),
                )
              ) {
                throw new Error('Readback not confirmed.');
              }
            } else if (op.kind === 'rest') {
              await this.connection.post('/api/log-rest-day', {
                date: op.date,
                resting: op.resting,
              });
              const result = z
                .object({ dates: z.array(z.string()) })
                .parse(
                  await this.connection.get('/api/log-rest-day', { from: op.date, to: op.date }),
                );
              if (result.dates.includes(op.date) !== op.resting) {
                throw new Error('Readback not confirmed.');
              }
            } else if (op.kind === 'goal-review') {
              await this.connection.post('/api/nutrition-goals/touch-review', {});
            } else {
              if (!this.connection.patch) {
                throw new Error('Preference writes unavailable.');
              }
              const response = preferencesSchema.parse(
                await this.connection.patch('/api/user/preferences', op.payload).finally(() =>
                  dropSharedRead(this.connection, '/api/user/preferences'),
                ),
              );
              if (!sameFields(response, op.payload)) {
                throw new Error('Readback not confirmed.');
              }
              await this.write((state) => ({
                preferences: Object.assign(
                  {},
                  response,
                  ...state.operations.flatMap((x) =>
                    x.kind === 'preferences' && x.id !== op.id && !deadLettered(x) ? [x.payload] : [],
                  ),
                ),
              }));
            }
          } catch (cause) {
            if (!(cause instanceof ChangeRefused) && !isRejectedForGood(cause)) {
              throw cause;
            }
            if (generation !== this.generation) {
              return;
            }
            // The server answered about this change and said no. Count it: it waits out a back-off
            // (the queue goes on without it), and at the fifth it is set aside. Either way it stays
            // queued and shown, so the next refresh cannot replace it (#4720).
            const rejected = countRefusal(
              refusalBefore(op),
              cause instanceof Error ? cause.message : 'Refused',
              this.now(),
            );
            const final = deadLettered({ rejected });
            const notice = final
              ? failureNotice(
                  'One change was kept on this phone only; the server did not accept it.',
                  cause,
                )
              : null;
            await this.write((state) => ({
              operations: state.operations.map((x) =>
                x.id === op.id ? { ...x, rejected, attempts: undefined } : x,
              ),
              ...(notice ? { setAside: addNotice(state.setAside, notice) } : {}),
              error: null,
            }));
            if (!final) {
              waiting ??= rejected.error;
            }
            continue;
          }
          if (generation !== this.generation) {
            return;
          }
          await this.write((state) => {
            // The server now holds this value: an older set-aside one for the same thing is dropped
            // so Retry cannot put it back over this one.
            const at = state.operations.findIndex((x) => x.id === op.id);
            const next = withoutReplaced(
              state.operations,
              op,
              state.setAside,
              (x) => state.operations.indexOf(x) < at,
            );
            return {
              operations: next.operations.filter((x) => x.id !== op.id),
              setAside: next.setAside,
              error: null,
              // The accepted preference is the server's now; the screen shows it, not the dropped one.
              ...(op.kind === 'preferences' && next.setAside !== state.setAside
                ? {
                    preferences: Object.assign(
                      {},
                      state.preferences,
                      op.payload,
                      ...next.operations.flatMap((x) =>
                        x.kind === 'preferences' && x.id !== op.id && !deadLettered(x) ? [x.payload] : [],
                      ),
                    ),
                  }
                : {}),
            };
          });
          if (accepted) {
            this.confirmedKinds.add(op.kind);
          }
        }
        if (waiting !== null && generation === this.generation) {
          throw new Error(waiting);
        }
        if (generation === this.generation) {
          // The set-aside notice has its own field and outlasts the sync; `error` is for live failures.
          this.publish({ error: null });
        }
      } catch (cause) {
        if (generation === this.generation) {
          const denied = isAuthRefusal(cause);
          if (denied) {
            this.denialRevision++;
          }
          this.publish({
            denied: this.current.denied || denied,
            error: failureNotice('Saved on this phone. Could not sync your changes yet.', cause),
          });
        }
      }
    })().finally(() => {
      const kinds = [...this.confirmedKinds];
      this.confirmedKinds.clear();
      if (generation === this.generation) {
        this.flushing = null;
        this.publish({ syncing: false });
      }
      // #4469: once per kind when the run ends, also one that stopped half way, not once per change.
      // After the queue is released, and caught per kind: a listener that throws must not leave the
      // store syncing for ever, nor stop the other kinds being announced. Not for a cancelled run
      // (sign-out, clear account): that account is not read again.
      for (const kind of generation === this.generation ? kinds : []) {
        try {
          this.changed(kind);
        } catch (failure) {
          reportError(failure);
        }
      }
    });
    return this.flushing;
  }
}
