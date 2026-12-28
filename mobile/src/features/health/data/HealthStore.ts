import { SLEEP_NIGHT_REMOVED_NOTICE } from '@trainingai/shared/errors';
import { z } from 'zod';
import { MutationSchema } from '@trainingai/shared/sync/mutation-schema';
import { supersededOnRetry } from '../../../core/sync/retry-rule.ts';
import { trimOlderCheckins } from '../../../core/sync/checkin-remainder.ts';
import {
  BodyMetadataPostSchema,
  validWaterMlDeltaOrNull,
} from '@trainingai/shared/validation/body-metrics';
import {
  parseManualNight,
  ManualSleepRemovePayloadSchema,
} from '@trainingai/shared/health/manual-sleep';
import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';
import type { AccountConnection } from '../../account/session.ts';
import { RefreshPolicy } from '../../../core/sync/RefreshPolicy.ts';
import {
  isAuthRefusal,
  UploadRejected,
  isNothingToAnswer,
  isRejectedForGood,
} from '../../account/api/client.ts';
import { lostValue, readPushAnswer } from '../../../core/sync/push-answer.ts';
import {
  addNotice,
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
import { toAestDay, weekStartForDay } from '@trainingai/shared/date-utils';
import { morningSchema, checkinSchema } from './checkin.ts';
import { dayCheckinHasAnswers } from '@trainingai/shared/validation/day-checkin';
import { PartialNightPayloadSchema } from '@trainingai/shared/health/partial-night';
import {
  bodySpec,
  sleepSpec,
  bodySchema,
  sleepSchema,
  type BodyData,
  type SleepRow,
} from './models.ts';
import { failureNotice, reportError } from '../../../core/reporting/index.ts';
import { withLoggedDeviceSteps } from '@trainingai/shared/health/activity-steps';
import { knownDeviceSteps, typedStepsShown } from '@trainingai/shared/health/day-steps';
import { deviceTimezone } from '../../../shared/device-timezone.ts';
import { UndoRefused } from '../../../shared/ui/undo/UndoStore.ts';
import { HELD_COPY_MS } from '../../workouts/data/WorkoutResources.ts';
import { holdFigures } from './held-body.ts';

export const HEALTH_DOMAINS = [
  'body_metrics',
  'manual_sleep',
  'manual_bedtime',
  'partial_night',
  'day_checkins',
] as const;
const operationSchema = MutationSchema.extend({
  id: z.uuid(),
  domain: z.enum(HEALTH_DOMAINS),
  acknowledged: z.boolean().default(false),
  attempted: z.boolean().default(true),
  /** On this phone only, never sent: the id of the water log this change takes back (an undo). */
  reverses: z.uuid().optional(),
  /** A count kept by a build before `rejected`; read as the refusals so far (refusalBefore). */
  attempts: z.number().int().positive().optional(),
  /**
   * The server's refusals of this push (#4720): counted with a back-off, then set aside at
   * MAX_MUTATION_ATTEMPTS. The change stays queued and shown until Retry or Discard in Sync health.
   */
  rejected: rejectionSchema.optional(),
}).superRefine((operation, context) => {
  const p = operation.payload;
  const valid =
    operation.domain === 'partial_night'
      ? PartialNightPayloadSchema.safeParse(p).success
      : operation.domain === 'day_checkins'
      ? morningSchema.safeParse(p).success && dayCheckinHasAnswers(p)
      : operation.domain === 'manual_bedtime'
        ? z
            .object({ at: z.string().datetime({ offset: true }).nullable() })
            .strict()
            .safeParse(p).success
        : operation.domain === 'manual_sleep'
          ? (p.deleted === true
              ? ManualSleepRemovePayloadSchema
              : z
                  .object({
                    id: z.uuid(),
                    sleepStart: z.string().datetime({ offset: true }),
                    sleepEnd: z.string().datetime({ offset: true }),
                  })
                  .strict()
            ).safeParse(p).success
          : 'waterMlDelta' in p
            ? Object.keys(p).length === 1 &&
              typeof p.waterMlDelta === 'number' &&
              validWaterMlDeltaOrNull(p.waterMlDelta) !== null
            : // #5238: a typed step count may carry the devices' count it was typed against.
              Object.keys(p).filter((key) => key !== 'stepsDevice' || !('steps' in p)).length === 1 &&
              BodyMetadataPostSchema.safeParse(
                'bodyFatPct' in p ? { bodyFat: p.bodyFatPct } : p,
              ).success &&
              Object.values(p).every((v) => typeof v === 'number');
  if (!valid) {
    context.addIssue({ code: 'custom', message: 'Invalid health change.' });
  }
});
const isPartial = (body: BodyData | null) => (body?.degraded?.length ?? 0) > 0;
/** What a read came to: answered (`good`), answered with a mark (`marked`), or not answered. */
type ReadResult = 'good' | 'marked' | 'failed';
export type HealthOperation = z.infer<typeof operationSchema>;
const verdictResponseSchema = z.object({
  date: z.string(),
  state: z.enum(['acknowledged', 'corrected']),
});
const readinessResponseSchema = z.object({
  date: z.string(),
  state: z.enum(['rated', 'dismissed']),
});
const savedSchema = z.object({
  version: z.literal(1),
  origin: z.string(),
  userId: z.string(),
  body: bodySpec('').schema.nullable(),
  sleep: z.array(sleepSchema).nullable(),
  bodyAt: z.number(),
  sleepAt: z.number(),
  /** The last good body answer, kept while `body` is a marked one that took figures from it (#4528). */
  // A held copy that cannot be read is dropped, never a reason the saved records fail to open.
  held: bodySpec('').schema.nullable().default(null).catch(null),
  heldAt: z.number().default(0).catch(0),
  stale: z.boolean().default(false),
  operations: z.array(operationSchema),
  checkins: z.record(z.string(), checkinSchema.nullable()).default({}),
  verdictResponses: z.array(verdictResponseSchema).default([]),
  readinessResponses: z.array(readinessResponseSchema).default([]),
  setAside: noticesSchema,
  // #4720: queued changes that stopped parsing, kept as stored (core/sync/unreadable.ts).
  unreadable: z.array(unreadableSchema).default([]),
});
// The cached body and sleep answers are a copy of the server's, not the person's data (#4725). One
// that no longer parses is dropped with its timestamp, so the open reads it again from the server
// instead of closing the store over the queue saved beside it.
function dropUnreadableCache(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return value;
  }
  const record = { ...(value as Record<string, unknown>) };
  if (record.body != null && !bodySpec('').schema.nullable().safeParse(record.body).success) {
    record.body = null;
    record.bodyAt = 0;
  }
  if (record.sleep != null && !z.array(sleepSchema).safeParse(record.sleep).success) {
    record.sleep = null;
    record.sleepAt = 0;
  }
  return record;
}
export type HealthState = {
  ready: boolean;
  body: BodyData | null;
  sleep: SleepRow[] | null;
  operations: HealthOperation[];
  bodyAt: number;
  sleepAt: number;
  held: BodyData | null;
  heldAt: number;
  syncing: boolean;
  refreshing: boolean;
  error: string | null;
  bodyError: string | null;
  sleepError: string | null;
  denied: boolean;
  stale: boolean;
  checkins: Record<string, z.infer<typeof checkinSchema> | null>;
  verdictResponses: z.infer<typeof verdictResponseSchema>[];
  readinessResponses: z.infer<typeof readinessResponseSchema>[];
  /** The set-aside notice, kept on disk until the person has seen it (acknowledgeSetAside). */
  setAside: string[];
  unreadable: Unreadable[];
};
export const emptyHealthState: HealthState = {
  ready: false,
  body: null,
  sleep: null,
  operations: [],
  bodyAt: 0,
  sleepAt: 0,
  held: null,
  heldAt: 0,
  syncing: false,
  refreshing: false,
  error: null,
  bodyError: null,
  sleepError: null,
  denied: false,
  stale: false,
  checkins: {},
  verdictResponses: [],
  readinessResponses: [],
  setAside: [],
  unreadable: [],
};
const key = 'health-records.v1';
// What a queued change is about, so a held-back change keeps only the later ones about the same
// thing behind it: a water log and its undo, a night and its removal. The rest go ahead.
// One entry per domain, never inferred: the fields that identify the row, or null for a change
// that names no row (it is its own row, matched to nothing).
export const SUBJECTS: Record<HealthOperation['domain'], (op: HealthOperation) => unknown[] | null> = {
  // The fields a body entry sets: the server writes each, so two entries with the same set
  // are about the same row-fields; one that sets other fields never replaces this one.
  body_metrics: (op) => [
    op.date,
    Object.keys(op.payload)
      .filter((key) => key !== 'stepsDevice')
      .sort()
      .join('+'),
  ],
  // The server keeps one live manual night per wake date (saveManualSleepNight), whatever the
  // night's id, so a save or removal on that date replaces the one before it.
  manual_sleep: (op) => [op.date],
  partial_night: (op) => [op.payload.id],
  // A check-in save writes only the answers it carries (#5104), so a newer one for the same day and
  // phase takes over those answers only; an older set-aside one keeps the rest.
  day_checkins: (op) => [op.date, op.payload.phase ?? 'morning'],
  // The server keeps one bedtime per night date (setManualSleepStart(userId, date, at)), so a
  // newer bedtime for the same date replaces an older one.
  manual_bedtime: (op) => [op.date],
};
export function subject(op: HealthOperation) {
  const fields = SUBJECTS[op.domain]?.(op);
  if (!fields || fields.some((field) => typeof field !== 'string' || !field)) {
    return `op:${op.id}`;
  }
  return `${op.domain}:${JSON.stringify(fields)}`;
}
// Set-aside changes that a later accepted one makes obsolete: the same record, earlier in the queue.
// Retrying them would put an older value over the newer one the server already holds.
function replacedBy(accepted: HealthOperation, queue: HealthOperation[]): string[] {
  if ('waterMlDelta' in accepted.payload || accepted.reverses) {
    return [];
  }
  const at = queue.findIndex((op) => op.id === accepted.id);
  return queue
    .slice(0, Math.max(at, 0))
    .filter(
      (op) =>
        deadLettered(op) &&
        !('waterMlDelta' in op.payload) &&
        subject(op) === subject(accepted),
    )
    .map((op) => op.id);
}
// A set-aside check-in keeps the answers the accepted one did not give; the rest of its kind go.
function settleOlder(accepted: HealthOperation, queue: HealthOperation[]) {
  const older = new Set(replacedBy(accepted, queue));
  if (accepted.domain !== 'day_checkins') {
    return { older, queue };
  }
  const trimmed = trimOlderCheckins(queue, older, () => [accepted]);
  return { older: trimmed.emptied, queue: trimmed.queue };
}
// The kind of entry a notice names, never its value.
function entryName(op: HealthOperation) {
  switch (op.domain) {
    case 'body_metrics':
      return 'weightKg' in op.payload ? 'weight entry' : 'steps' in op.payload ? 'steps entry' : 'body entry';
    case 'manual_sleep':
    case 'partial_night':
      return 'sleep entry';
    case 'manual_bedtime':
      return 'bedtime';
    default:
      return 'check-in';
  }
}
// An older set-aside change must not be retried over a later live one about the same record.
// Water logs and undos are amounts, not values, so none count.
function sameValueRow(older: HealthOperation, newer: HealthOperation): boolean {
  return (
    !('waterMlDelta' in older.payload) &&
    !older.reverses &&
    !('waterMlDelta' in newer.payload) &&
    !newer.reverses &&
    subject(older) === subject(newer)
  );
}
const sameKind = (earlier: HealthOperation, later: HealthOperation) =>
  subject(earlier) === subject(later);
/** What a confirmed run tells the app: `workouts` is whether the workout catalogue may have changed. */
export type HealthChange = { workouts: boolean };
export class HealthStore {
  private current = emptyHealthState;
  private listeners = new Set<() => void>();
  private writes: Promise<unknown> = Promise.resolve();
  // Writes begun and not yet settled. An enqueue publishes only after its write, so while this is
  // above zero a queue that looks empty may be about to fill (#4356).
  private unsettled = 0;
  private generation = 0;
  private canceled = false;
  private revision = 0;
  private initialization: Promise<void> | null = null;
  private flushing: Promise<void> | null = null;
  private reading: Promise<void> | null = null;
  private refreshAgain = false;
  private policy: RefreshPolicy;
  private policyDay: string | null = null;
  constructor(
    private storage: ScopedStorage,
    readonly connection: AccountConnection,
    private uuid: () => string,
    private invalidate: (change?: HealthChange) => void = () => {},
    private now = Date.now,
  ) {
    this.policy = new RefreshPolicy(now, 300_000);
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  getSnapshot = () => this.current;
  private publish(patch: Partial<HealthState>) {
    this.current = { ...this.current, ...patch };
    this.listeners.forEach((listener) => listener());
  }
  initialize() {
    if (this.initialization) {
      return this.initialization;
    }
    const generation = this.generation;
    this.initialization = (async () => {
      try {
        const raw = await this.storage.get(key);
        // One queued change that no longer parses is set aside on its own; the rest open (#4720).
        const saved = raw
          ? savedSchema.parse(
              dropUnreadableCache(
                isolateUnreadable(JSON.parse(raw), { operations: operationSchema }, this.now())
                  .value,
              ),
            )
          : null;
        if (
          saved &&
          (saved.origin !== this.connection.origin || saved.userId !== this.connection.userId)
        ) {
          throw new Error('Wrong account.');
        }
        if (generation !== this.generation) {
          return;
        }
        this.publish({ ...(saved ?? {}), ready: true, error: null });
        this.policyDay = toAestDay(
          new Date(saved?.bodyAt || this.now()),
          this.connection.timezone ?? deviceTimezone(),
        );
        // A saved answer the server marked as missing a part (#4517) is shown but never trusted as fresh.
        if (saved?.bodyAt && saved.sleepAt && !saved.stale && !isPartial(saved.body)) {
          this.policy.succeeded(Math.min(saved.bodyAt, saved.sleepAt));
        }
      } catch (failure) {
        if (generation === this.generation) {
          this.publish({
            error: failureNotice(
              'Could not open saved health records. Existing records have been preserved.',
              failure,
            ),
          });
        }
      }
    })();
    return this.initialization;
  }
  private write(change: (state: HealthState) => Partial<HealthState>) {
    const generation = this.generation;
    this.unsettled++;
    const result = this.writes.then(async () => {
      if (generation !== this.generation) {
        throw new Error('Account changed.');
      }
      const next = { ...this.current, ...change(this.current) };
      await this.storage.set(
        key,
        JSON.stringify({
          ...next,
          version: 1,
          origin: this.connection.origin,
          userId: this.connection.userId,
        }),
      );
      if (generation === this.generation) {
        this.publish(next);
      }
    }).finally(() => {
      this.unsettled--;
    });
    this.writes = result.catch(() => undefined);
    return result;
  }
  async logMetric(
    field: 'weightKg' | 'bodyFat' | 'steps',
    value: number,
    date: string,
    deviceSteps?: number | null,
  ) {
    // #5238: the devices' count on screen when the number was typed, so the server can tell a floor
    // from a correction even when a larger count reached it while this entry waited.
    const payload = BodyMetadataPostSchema.parse({
      [field]: value,
      ...(field === 'steps' && deviceSteps != null ? { stepsDevice: deviceSteps } : {}),
    });
    await this.enqueue(
      'body_metrics',
      date,
      field === 'bodyFat' ? { bodyFatPct: payload.bodyFat } : payload,
    );
  }
  /**
   * A signed change to the day's water: a log is positive, an undo the same amount negative. The
   * server floors the day at 0 and the overlay below does the same, so a correction queued on an
   * empty or smaller day never shows a negative total.
   *
   * `id` is for a log that may be applied twice (a home-screen widget tap read again after a
   * crash): a change already holding that id is not added again. `reverses` marks this change as the
   * undo of an earlier one, so that if the server never takes the log, the undo is set aside with it.
   * Returns the id of the queued change.
   */
  private setAsideIds = new Set<string>();
  async addWater(ml: number, date: string, id?: string, reverses?: string): Promise<string> {
    const delta = validWaterMlDeltaOrNull(ml);
    if (delta === null) {
      throw new Error('Enter an amount of up to 5,000 ml, not 0.');
    }
    if (id && this.current.operations.some((operation) => operation.id === id)) return id;
    const target = reverses
      ? this.current.operations.find((operation) => operation.id === reverses)
      : undefined;
    if (reverses && (this.setAsideIds.has(reverses) || (target && deadLettered(target)))) {
      throw new UndoRefused('That log was not saved, so there is nothing to undo.');
    }
    return this.enqueue('body_metrics', date, { waterMlDelta: delta }, undefined, id, reverses);
  }
  async saveNight(sleepStart: string, sleepEnd: string, timezone: string, id?: string) {
    const input = { id: id ?? this.uuid(), sleepStart, sleepEnd };
    const parsed = parseManualNight(input, timezone, new Date(this.now()));
    if (!parsed.ok) {
      throw new Error(`That night cannot be saved: ${parsed.reason}.`);
    }
    await this.enqueue('manual_sleep', parsed.night.date, input);
  }
  async removeNight(id: string, date: string) {
    const night = overlaySleep(this.current.sleep ?? [], this.current.operations).find(
      (row) => row.id === id,
    );
    if (!night?.manualEntry) {
      throw new Error('Only a night entered by hand can be removed.');
    }
    await this.enqueue('manual_sleep', date, { id, deleted: true });
  }
  // #2265: queued like any health write and shown at once by overlaySleep.
  async markNightPartial(id: string, partial: boolean) {
    const night = overlaySleep(this.current.sleep ?? [], this.current.operations).find(
      (row) => row.id === id,
    );
    if (!night || night.manualEntry || night.localOnly) {
      throw new Error('Only a night your ring or phone measured can be marked partial.');
    }
    // The night's own date, never the caller's: the overlay matches rows by date, the server by id.
    await this.enqueue('partial_night', night.date, { id, partial });
  }
  async rememberBedtime(date: string, at: string | null) {
    if (
      !overlaySleep(this.current.sleep ?? [], this.current.operations).some(
        (row) => row.date === date && !row.manualEntry,
      )
    ) {
      throw new Error('No measured sleep recorded for that night.');
    }
    await this.enqueue('manual_bedtime', date, { at });
  }
  async saveCheckin(
    date: string,
    payload: z.infer<typeof morningSchema>,
    response?: 'acknowledged' | 'corrected',
  ) {
    const parsed = morningSchema.parse(payload);
    if (!dayCheckinHasAnswers(parsed)) {
      throw new Error('Choose an answer before saving.');
    }
    await this.enqueue('day_checkins', date, parsed, response);
  }
  /**
   * Records that the owner disagreed with (or accepted) a sleep verdict, without a check-in.
   * Queued like the response that rides on a check-in save, so a tap made offline is sent later
   * rather than lost; the value itself is still written by the check-in.
   */
  async respondToVerdict(date: string, state: 'acknowledged' | 'corrected') {
    if (this.canceled || !this.current.ready || this.current.denied) {
      throw new Error('Check your account before responding to a sleep verdict.');
    }
    await this.write((current) => ({
      verdictResponses: [
        ...current.verdictResponses.filter((r) => r.date !== date),
        { date, state },
      ],
    }));
    void this.sync();
  }
  /**
   * Records that the owner answered or skipped the readiness question, queued like a sleep
   * verdict response so a tap made offline is sent later. It records that the question was
   * answered, never that the score was right; the answer itself is the check-in's `vsNormal`.
   */
  async respondToReadiness(date: string, state: 'rated' | 'dismissed') {
    if (this.canceled || !this.current.ready || this.current.denied) {
      throw new Error('Check your account before answering the readiness question.');
    }
    await this.write((current) => ({
      readinessResponses: [
        ...current.readinessResponses.filter((r) => r.date !== date),
        { date, state },
      ],
    }));
    void this.sync();
  }
  async readCheckin(date: string) {
    const generation = this.generation;
    const revision = this.revision;
    const data = checkinSchema
      .nullable()
      .parse(await this.connection.get('/api/day-checkin', { date, phase: 'morning' }));
    if (generation !== this.generation || revision !== this.revision) {
      return false;
    }
    if (
      !data &&
      this.current.operations.some(
        (op) => op.domain === 'day_checkins' && op.date === date && op.acknowledged,
      )
    ) {
      return false;
    }
    const covered = this.current.operations
      .filter((op) => op.domain === 'day_checkins' && op.date === date && op.acknowledged)
      .map((op) => op.id);
    // An answer still waiting here (held back or set aside) is not written over by the server's
    // "none" (#4720); the screens keep showing it from the queue.
    const kept =
      !data &&
      this.current.operations.some(
        (op) => op.domain === 'day_checkins' && op.date === date && !covered.includes(op.id),
      );
    await this.write((state) =>
      revision === this.revision
        ? {
            ...(kept ? {} : { checkins: { ...state.checkins, [date]: data } }),
            operations: state.operations.filter((op) => !covered.includes(op.id)),
          }
        : {},
    );
    return revision === this.revision;
  }
  private async enqueue(
    domain: HealthOperation['domain'],
    date: string,
    payload: Record<string, unknown>,
    response?: 'acknowledged' | 'corrected',
    id?: string,
    reverses?: string,
  ): Promise<string> {
    if (this.canceled || !this.current.ready || this.current.denied) {
      throw new Error('Check your account before logging health records.');
    }
    const change = operationSchema.parse({
      id: id ?? this.uuid(),
      domain,
      date,
      payload,
      attempted: false,
      ...(reverses ? { reverses } : {}),
    });
    this.revision++;
    await this.write((state) => ({
      operations: [...state.operations, change],
      error: null,
      ...(response
        ? {
            verdictResponses: [
              ...state.verdictResponses.filter((r) => r.date !== date),
              { date, state: response },
            ],
          }
        : {}),
    }));
    this.invalidate();
    void this.sync();
    return change.id;
  }
  // `quiet` forces the read without showing the refreshing spinner, for background polling.
  refresh(manual = false, { quiet = false }: { quiet?: boolean } = {}) {
    if (this.reading) {
      return this.reading;
    }
    this.reading = (async () => {
      await this.initialize();
      const timezone =
        this.connection.timezone ?? deviceTimezone();
      const day = toAestDay(new Date(this.now()), timezone);
      if (this.policyDay !== day) {
        this.policyDay = day;
        this.policy.invalidate();
      }
      if (this.canceled || !this.current.ready || (!manual && !this.policy.shouldRefresh())) {
        return;
      }
      this.publish({ refreshing: manual && !quiet });
      const revision = this.revision;
      const [body, sleep] = await Promise.all([this.read('body_metrics'), this.read('manual_sleep')]);
      // A marked body answer is shown (its missing figures held), but it is not a success: it is read
      // again through the backoff instead of standing for the view's whole lifetime.
      if (body === 'good' && sleep !== 'failed' && revision === this.revision) {
        try {
          await this.write(() => (revision === this.revision ? { stale: false } : {}));
          if (revision === this.revision) {
            this.policy.succeeded();
            this.publish({ denied: false });
          }
        } catch (failure) {
          this.publish({
            bodyError: failureNotice(
              'Could not save updated health records.',
              failure,
            ),
          });
          this.policy.failed();
        }
      } else {
        this.policy.failed();
      }
      this.publish({ refreshing: false });
    })().finally(() => {
      this.reading = null;
      if (this.refreshAgain && !this.canceled) {
        this.refreshAgain = false;
        this.policy.invalidate();
        return this.refresh();
      }
    });
    return this.reading;
  }
  /** The notice on screen came from a failed body read (not a failed save, which a later read does not undo). */
  private bodyReadFailed = false;
  /**
   * The last good body answer, if it can still stand in for a marked one: the body figures held, or
   * the copy a marked answer took its figures from. Only from the same local day and under
   * HELD_COPY_MS old; a clock set back gives a negative age, which is not held.
   */
  private goodCopy(): { data: BodyData; at: number } | null {
    const { body, bodyAt, held, heldAt } = this.current;
    const good = body && !isPartial(body) ? { data: body, at: bodyAt } : held ? { data: held, at: heldAt } : null;
    if (!good || !good.at) return null;
    const age = this.now() - good.at;
    if (age < 0 || age > HELD_COPY_MS) return null;
    // #4541. A saved record that was damaged or edited by hand must not pass on `heldAt` alone: a held
    // body is itself unmarked, and its own row is today's (a body with no row for the day has no date to check).
    if (isPartial(good.data)) return null;
    const tz = this.connection.timezone ?? deviceTimezone();
    const today = toAestDay(new Date(this.now()), tz);
    const own = good.data.today?.date;
    if (own !== undefined && own !== today) return null;
    return toAestDay(new Date(good.at), tz) === today ? good : null;
  }
  /**
   * What a body answer writes. A good answer replaces everything. A marked one (#4517) takes the
   * figures behind its named reads from the good copy held and the rest from itself, so a food just
   * logged shows while a failed workouts read cannot lower the burn (#4528). `covered` are the
   * person's own changes this answer carries; the held copy is not an answer to them, so they are laid
   * over it first and what it holds already includes them. Nothing held (none, another day, over
   * half an hour old): the marked answer shows as it is.
   */
  private bodyPatch(data: BodyData, covered: HealthOperation[]): Partial<HealthState> {
    const answered = { bodyAt: this.now(), bodyError: null };
    const good = isPartial(data) ? this.goodCopy() : null;
    if (!good) return { body: data, ...answered, held: null, heldAt: 0 };
    const today = toAestDay(new Date(this.now()), this.connection.timezone ?? deviceTimezone());
    const laid = overlayBody(good.data, covered, today) ?? good.data;
    // Kept marked: it is read again through the backoff, and again on opening.
    return { body: holdFigures(data, laid), ...answered, held: laid, heldAt: good.at };
  }
  private async read(domain: HealthOperation['domain']): Promise<ReadResult> {
    const generation = this.generation;
    const revision = this.revision;
    const coveredOps = this.current.operations.filter(
      (op) =>
        op.domain !== 'day_checkins' &&
        (op.domain === 'body_metrics') === (domain === 'body_metrics') &&
        op.acknowledged,
    );
    const covered = coveredOps.map((op) => op.id);
    try {
      const data =
        domain === 'body_metrics'
          ? bodySpec('').schema.parse(await this.connection.get('/api/body-metadata'))
          : sleepSpec('').schema.parse(await this.connection.get('/api/sleep-sessions'));
      if (generation !== this.generation || revision !== this.revision) {
        return 'failed';
      }
      this.bodyReadFailed = false;
      if (
        domain === 'body_metrics' &&
        this.current.operations.some(
          (op) =>
            op.domain === 'body_metrics' &&
            'waterMlDelta' in op.payload &&
            op.attempted &&
            !op.acknowledged,
        )
      ) {
        return 'failed';
      }
      await this.write((state) =>
        revision !== this.revision
          ? {}
          : {
              ...(domain === 'body_metrics'
                ? this.bodyPatch(data as BodyData, coveredOps)
                : { sleep: data as SleepRow[], sleepAt: this.now(), sleepError: null }),
              operations: state.operations.filter((op) => !covered.includes(op.id)),
            },
      );
      if (revision !== this.revision) return 'failed';
      // The server answered and its answer is in place, marked or not: that is what an upload's
      // readback waits for. Whether it is fresh is the caller's to ask of this result, not a field
      // another read in flight could overwrite.
      return domain === 'body_metrics' && isPartial(data as BodyData) ? 'marked' : 'good';
    } catch (error) {
      if (generation === this.generation) {
        if (domain === 'body_metrics') this.bodyReadFailed = true;
        if (isAuthRefusal(error)) {
          this.publish({ denied: true, error: 'Check your account to access health records.' });
        }
        this.publish(
          domain === 'body_metrics'
            ? { bodyError: failureNotice('Could not refresh body measurements.', error) }
            : { sleepError: failureNotice('Could not refresh sleep records.', error) },
        );
      }
      return 'failed';
    }
  }
  /**
   * A marked body answer is read again without the person doing anything: the app's 60-second timer
   * calls this, and the refresh behind it keeps to the backoff (30 s, doubling, to five minutes).
   * A good answer, or none, makes it a no-op.
   */
  retryMarked() {
    return isPartial(this.current.body) ? this.refresh(false, { quiet: true }) : Promise.resolve();
  }
  async invalidateRecords() {
    await this.initialize();
    if (this.canceled || !this.current.ready) {
      return;
    }
    this.revision++;
    this.policy.invalidate();
    try {
      await this.write(() => ({ stale: true }));
      this.policy.invalidate();
      if (this.reading) {
        this.refreshAgain = true;
      } else {
        await this.refresh();
      }
    } catch (failure) {
      this.publish({ bodyError: failureNotice('Could not save health refresh status.', failure) });
    }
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
    if (this.canceled || !this.current.ready || this.current.denied) {
      return Promise.resolve();
    }
    // Nothing queued and no error to clear: skip the two "syncing" publishes. A sync uploads the
    // three queues and clears a stale error on success; nothing else.
    if (
      !this.current.error &&
      !this.current.operations.some((op) => !deadLettered(op)) &&
      !this.current.verdictResponses.length &&
      !this.current.readinessResponses.length
    ) {
      // A write still in flight may be the change about to be queued: wait for it, then decide.
      return this.unsettled ? this.writes.then(() => this.sync()) : Promise.resolve();
    }
    const generation = this.generation;
    this.publish({ syncing: true });
    this.flushing = (async () => {
      try {
        await this.writes;
        // A refusal is counted on the change, which waits out its back-off and then, at
        // MAX_MUTATION_ATTEMPTS, is set aside where Sync health lists it. It stays queued and
        // shown either way (#4720). Changes of other kinds go ahead of one that is waiting.
        let waitingError: Error | null = null;
        while (generation === this.generation) {
          const change = nextToSend(this.current.operations, this.now(), sameKind);
          if (!change) {
            break;
          }
          if (!change.acknowledged) {
            if (!change.attempted) {
              this.revision++;
              await this.write((state) => ({
                operations: state.operations.map((op) =>
                  op.id === change.id ? { ...op, attempted: true } : op,
                ),
              }));
            }
            const mutation = {
              id: change.id,
              domain: change.domain,
              date: change.date,
              payload: change.payload,
            };
            if (generation !== this.generation) {
              return;
            }
            const result = (await this.connection.post('/api/sync/push', {
              mutations: [mutation],
            })) as { processed?: number; errors?: unknown[]; warnings?: unknown };
            if (generation !== this.generation) {
              return;
            }
            if (!Array.isArray(result.errors)) {
              throw new Error('Upload not confirmed.');
            }
            const verdict = readPushAnswer(
              { ...change, attempts: refusalBefore(change)?.attempts },
              result,
            );
            if (verdict.kind === 'hold') {
              throw new Error(verdict.error);
            }
            if (verdict.kind === 'refused') {
              const refusal = await this.refuse(change, verdict.error);
              if (refusal !== null) {
                waitingError ??= new Error(
                  // An older server refuses a negative water delta in its own terms: say what to do.
                  typeof change.payload.waterMlDelta === 'number' &&
                    change.payload.waterMlDelta < 0 &&
                    /waterMlDelta/.test(verdict.error)
                    ? 'Could not undo. Update TrainingAi and try again.'
                    : verdict.error,
                );
              }
              continue;
            }
            if (verdict.kind === 'accepted' && verdict.deletedRow) {
              await this.dropRemovedBedtime(change);
              this.confirm(true);
              continue;
            }
            this.revision++;
            await this.write((state) => {
              // The server now holds a newer value for this record: an older one of ours that was
              // set aside would overwrite it on Retry, so it is dropped instead (#4726). A water
              // log is an amount to add, not a value, so none of those are replaced.
              const { older, queue } = settleOlder(change, state.operations);
              const named = state.operations.find((op) => older.has(op.id));
              let setAside = named
                ? addNotice(state.setAside, replacedNotice(entryName(named)))
                : state.setAside;
              // The rest of the entry was stored; sending it again would not store the value (#5012).
              if (lostValue(change.id, result)) {
                setAside = addNotice(
                  setAside,
                  `Part of one ${entryName(change)} was not saved: the server does not accept that value.`,
                );
              }
              return {
                operations: queue
                  .filter((op) => !older.has(op.id))
                  .map((op) => (op.id === change.id ? { ...op, acknowledged: true } : op)),
                ...(setAside === state.setAside ? {} : { setAside }),
              };
            });
          }
          let confirmed: boolean;
          if (change.domain === 'day_checkins') {
            confirmed = await this.readCheckin(change.date);
          } else {
            const readback = await this.read(change.domain);
            confirmed = readback !== 'failed';
            // A marked answer confirms the upload; it still goes back through the backoff.
            if (readback === 'marked') this.policy.failed();
          }
          if (!confirmed) {
            throw new Error('Readback not confirmed.');
          }
          // A weight, steps or water entry feeds no program or recovery figure.
          this.confirm(change.domain !== 'body_metrics');
        }
        if (waitingError && generation === this.generation) {
          throw waitingError;
        }
        while (generation === this.generation && this.current.verdictResponses.length) {
          const response = this.current.verdictResponses[0];
          let notice: string | null = null;
          try {
            await this.connection.post('/api/sleep-verdict', response);
          } catch (failure) {
            // A 400/422 will never be accepted; drop the answer rather than jam the queue behind it.
            // So is a 404 in the server's own JSON (no verdict was announced that day): dropped quietly.
            if (isNothingToAnswer(failure)) {
              // nothing to answer, nothing to tell the person
            } else if (!isRejectedForGood(failure)) {
              throw failure;
            } else {
              notice = failureNotice(
                'One answer was kept on this phone only; the server did not accept it.',
                failure,
              );
            }
          }
          if (generation !== this.generation) {
            return;
          }
          await this.write((state) => ({
            verdictResponses: state.verdictResponses.filter((r) => r !== response),
            ...(notice ? { setAside: addNotice(state.setAside, notice) } : {}),
          }));
          this.confirm(false);
        }
        while (generation === this.generation && this.current.readinessResponses.length) {
          const response = this.current.readinessResponses[0];
          let notice: string | null = null;
          try {
            await this.connection.post('/api/readiness-verdict', response);
          } catch (failure) {
            // A 400/422 will never be accepted; drop the answer rather than jam the queue behind it.
            // So is a 404 in the server's own JSON (no verdict was announced that day): dropped quietly.
            if (isNothingToAnswer(failure)) {
              // nothing to answer, nothing to tell the person
            } else if (!isRejectedForGood(failure)) {
              throw failure;
            } else {
              notice = failureNotice(
                'One answer was kept on this phone only; the server did not accept it.',
                failure,
              );
            }
          }
          if (generation !== this.generation) {
            return;
          }
          await this.write((state) => ({
            readinessResponses: state.readinessResponses.filter((r) => r !== response),
            ...(notice ? { setAside: addNotice(state.setAside, notice) } : {}),
          }));
          this.confirm(false);
        }
        if (generation === this.generation) {
          // The set-aside notice has its own field and outlasts the sync; `error` is for live failures.
          this.publish({ error: null });
        }
      } catch (failure) {
        if (generation === this.generation) {
          this.publish({
            error: failureNotice(
              'Saved on this phone. Health changes will upload when connected.',
              failure,
            ),
          });
        }
      }
    })().finally(() => {
      const confirmed = this.confirmed;
      this.confirmed = null;
      if (generation === this.generation) {
        this.flushing = null;
        this.publish({ syncing: false });
      }
      // Once per run, also for a run that stopped half way: what it confirmed is on the server.
      // After the queue is released, and caught: a listener that throws must not leave the store
      // syncing for ever with the rest of the queue behind it. Not for a run that was cancelled
      // (sign-out, clear account): its views are gone and the account must not be read again.
      if (confirmed && generation === this.generation) {
        try {
          this.invalidate(confirmed);
        } catch (failure) {
          reportError(failure);
        }
      }
    });
    return this.flushing;
  }
  // #4469: an upload run folds its confirmations into one invalidation when it ends, instead of one
  // per change; `workouts` says whether any of them can alter the workout catalogue.
  private confirmed: HealthChange | null = null;
  private confirm(workouts: boolean) {
    this.confirmed = { workouts: (this.confirmed?.workouts ?? false) || workouts };
  }
  // #5258: every night of that date has been removed, so its queued bedtimes go, set-aside ones
  // included, with the copy of the night. A later one queued behind a night this phone is entering
  // again stays; the skipped one never does, or it would be sent again at once without end. The night
  // entered again carries its own start time, so nothing is owed to the skipped bedtime. Nothing is
  // said for a cleared bedtime or a night this phone removed itself.
  private dropRemovedBedtime(change: HealthOperation) {
    this.revision++;
    return this.write((state) => {
      const nights = state.operations.filter(
        (op) => op.domain === 'manual_sleep' && op.date === change.date,
      );
      const again = state.operations.findIndex((op) =>
        nights.some((night) => night.id === op.id && night.payload.deleted !== true),
      );
      const tell =
        change.payload.at !== null && !nights.some((night) => night.payload.deleted === true);
      return {
        operations: state.operations.filter(
          (op, index) =>
            !(
              op.id === change.id ||
              (op.domain === 'manual_bedtime' &&
                op.date === change.date &&
                (again === -1 || index < again))
            ),
        ),
        sleep: state.sleep?.filter((row) => row.date !== change.date) ?? null,
        ...(tell ? { setAside: addNotice(state.setAside, SLEEP_NIGHT_REMOVED_NOTICE) } : {}),
      };
    });
  }
  // Counts one refusal against a queued change. Returns the server's words while it is only held
  // back (the caller reports them), or null when it is now set aside.
  private async refuse(change: HealthOperation, error: string): Promise<string | null> {
    const rejected = countRefusal(refusalBefore(change), error, this.now());
    const final = deadLettered({ rejected });
    this.revision++;
    // The undo of a log the server never took goes with it: sent alone it would take that amount
    // off water that was never added. Both leave the queue, net zero on this phone.
    const undone = final
      ? this.current.operations.filter((op) => op.reverses === change.id)
      : [];
    await this.write((state) => {
      if (final && undone.length) {
        this.setAsideIds.add(change.id);
        return {
          operations: state.operations.filter((op) => op.id !== change.id && op.reverses !== change.id),
          setAside: addNotice(
            state.setAside,
            failureNotice(
              `One ${entryName(change)} was kept on this phone only; the server did not accept it.`,
              new UploadRejected(),
            ),
          ),
        };
      }
      return {
        operations: state.operations.map((op) =>
          op.id === change.id ? { ...op, rejected, attempts: undefined } : op,
        ),
        ...(final
          ? {
              setAside: addNotice(
                state.setAside,
                failureNotice(
                  `One ${entryName(change)} was kept on this phone only; the server did not accept it.`,
                  new UploadRejected(),
                ),
              ),
            }
          : {}),
      };
    });
    return final ? null : error;
  }
  // Sync health: the changes set aside, and Retry / Discard for one of them.
  failed(): FailedItem[] {
    return [
      ...this.current.operations
        .filter((op) => deadLettered(op))
        .map((op) => failedItem('health', op.id, op.domain, op.date, op.rejected!)),
      ...unreadableItems('health', this.current.unreadable),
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
    this.revision++;
    await this.write((state) => {
      // A newer value for the same record is queued or already going up: sending this one after
      // it would put the older value over it. It is dropped, and the person is told.
      let operations = state.operations;
      const target = supersededOnRetry(operations, id, sameValueRow);
      const at = operations.findIndex((op) => op.id === id);
      const trimmed =
        target?.domain === 'day_checkins'
          ? trimOlderCheckins(operations, new Set([id]), (old) =>
              operations
                .slice(at + 1)
                .filter((op) => !deadLettered(op) && sameValueRow(old, op)),
            )
          : null;
      if (trimmed && !trimmed.emptied.size) {
        operations = trimmed.queue;
      } else if (target) {
        return {
          operations: state.operations.filter((op) => op.id !== id),
          setAside: addNotice(state.setAside, replacedNotice(entryName(target))),
        };
      }
      return {
        operations: operations.map((op) =>
          op.id === id && deadLettered(op) ? { ...op, rejected: undefined, attempts: undefined } : op,
        ),
      };
    });
    await this.sync();
  }
  // Discard: the change leaves the queue (with an undo that points at it), so its overlay goes and
  // the server's copy shows again.
  // `unreadable` says the item is a raw record that could not be read: only that record goes, never
  // a good change that happens to share its id.
  async discardRejected(id: string, unreadable = false) {
    this.revision++;
    if (unreadable) {
      await this.write((state) => ({
        unreadable: state.unreadable.filter((entry) => entry.id !== id),
      }));
      this.invalidate();
      return;
    }
    this.setAsideIds.add(id);
    await this.write((state) => ({
      operations: state.operations.filter(
        (op) => !((op.id === id && deadLettered(op)) || op.reverses === id),
      ),
    }));
    this.invalidate();
  }
  cancel() {
    this.canceled = true;
    this.generation++;
  }
}
export function overlayBody(
  base: BodyData | null,
  operations: HealthOperation[],
  today: string,
): BodyData | null {
  const bodyChanges = operations.filter((op) => op.domain === 'body_metrics');
  if (!base && !bodyChanges.length) {
    return null;
  }
  const result = base
    ? { ...base, recent: [...base.recent] }
    : ({
        today: null,
        recent: [],
        latestWeightKg: null,
        latestWeightDate: null,
        activeEnergyKcalToday: null,
      } as BodyData);
  for (const op of bodyChanges) {
    const index = result.recent.findIndex((row) => row.date === op.date);
    const row = bodySchema.parse(index >= 0 ? result.recent[index] : { date: op.date });
    const previousSteps = row.steps;
    let waterChange = 0;
    if (typeof op.payload.waterMlDelta === 'number') {
      // Floored at 0 like the server's own statement, so a queued correction larger than the day's
      // total cannot show a negative amount while it waits to sync.
      // A day's water is never 0: an undo back to nothing reads "not logged", as the server stores it.
      const before = row.waterMl ?? 0;
      const total = Math.max(0, before + op.payload.waterMlDelta);
      row.waterMl = base && total > 0 ? total : null;
      waterChange = base ? total - before : 0;
    } else if (typeof op.payload.bodyFatPct === 'number') {
      row.bodyFat = op.payload.bodyFatPct;
      row.bodyFatCorrected = null;
      row.bodyFatIsCorrected = false;
    } else {
      // #3095: a logged step count replaces the device's count, not the treadmill-inclusive figure
      // the row may carry, so the tile keeps the session's steps after a save.
      const { steps, stepsDevice, ...rest } = op.payload;
      Object.assign(row, rest);
      if (typeof steps === 'number') {
        // #5238: the server's rule for a number typed today, so the tile does not dip while it waits.
        const deviceNow = knownDeviceSteps(row);
        const shown =
          op.date >= today
            ? typedStepsShown(steps, typeof stepsDevice === 'number' ? stepsDevice : null, deviceNow)
            : steps;
        Object.assign(row, withLoggedDeviceSteps(row, shown));
        if (shown === steps) {
          row.stepsSource = 'manual';
          row.stepsDevice = deviceNow ?? (typeof stepsDevice === 'number' ? stepsDevice : null);
        }
      }
    }
    if (result.weekToDate && op.date >= weekStartForDay(today) && op.date <= today) {
      result.weekToDate = { ...result.weekToDate };
      if (typeof op.payload.waterMlDelta === 'number' && result.weekToDate.waterMl !== null) {
        result.weekToDate.waterMl = Math.max(0, result.weekToDate.waterMl + waterChange);
      }
      if (typeof op.payload.steps === 'number' && result.weekToDate.steps !== null) {
        result.weekToDate.steps += (row.steps ?? 0) - (previousSteps ?? 0);
      }
    }
    if (index >= 0) {
      result.recent[index] = row;
    } else {
      result.recent.push(row);
    }
    if (op.date === today) {
      result.today = row;
    }
    if (
      row.weightKg !== null &&
      (!result.latestWeightDate || op.date >= result.latestWeightDate)
    ) {
      result.latestWeightKg = row.weightKg;
      result.latestWeightDate = op.date;
    }
    if (typeof op.payload.weightKg === 'number') {
      result.weightTrend = [
        ...(result.weightTrend ?? []).filter((point) => point.date !== op.date),
        { date: op.date, weightKg: op.payload.weightKg },
      ];
    }
  }
  result.recent.sort((a, b) => b.date.localeCompare(a.date));
  if (result.today?.date !== today) {
    result.today = null;
  }
  return result;
}
const PENDING_MARK = '1970-01-01T00:00:00.000Z';
export function overlaySleep(base: SleepRow[], operations: HealthOperation[]): SleepRow[] {
  let rows = [...base];
  for (const op of operations.filter(
    (op) =>
      op.domain === 'manual_sleep' ||
      op.domain === 'manual_bedtime' ||
      op.domain === 'partial_night',
  )) {
    if (op.domain === 'partial_night') {
      // The server marks every device row of the wake date; the instant is a placeholder.
      rows = rows.map((row) =>
        row.date === op.date && !row.manualEntry
          ? { ...row, partialNightAt: op.payload.partial === true ? PENDING_MARK : null }
          : row,
      );
      continue;
    }
    if (op.domain === 'manual_bedtime') {
      rows = rows.map((row) =>
        row.date === op.date
          ? {
              ...row,
              manualSleepStart: typeof op.payload.at === 'string' ? op.payload.at : null,
            }
          : row,
      );
      continue;
    }
    if (op.payload.deleted === true) {
      rows = rows.filter((row) => !(row.id === op.payload.id && row.manualEntry));
      continue;
    }
    if (rows.some((row) => row.date === op.date && !row.manualEntry)) {
      continue;
    }
    rows = rows.filter((row) => row.date !== op.date);
    rows.push(
      sleepSchema.parse({
        ...op.payload,
        date: op.date,
        manualEntry: true,
        durationHours:
          Math.round(
            (Date.parse(String(op.payload.sleepEnd)) -
              Date.parse(String(op.payload.sleepStart))) /
              36_000,
          ) / 100,
      }),
    );
  }
  return rows.sort((a, b) => b.date.localeCompare(a.date));
}
