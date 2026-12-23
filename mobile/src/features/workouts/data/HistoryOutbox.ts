import { z } from 'zod';
import { MutationSchema } from '@trainingai/shared/sync/mutation-schema';
import { EditedAtSchema, withEditedAt } from '@trainingai/shared/sync/edited-at';
import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';
import type { AccountConnection } from '../../account/session.ts';
import { failureNotice } from '../../../core/reporting/index.ts';
import { readPushAnswer } from '../../../core/sync/push-answer.ts';
import { supersededOnRetry } from '../../../core/sync/retry-rule.ts';
import {
  ChangeRefused,
  countRefusal,
  deadLettered,
  failedItem,
  addNotice,
  noticesSchema,
  replacedNotice,
  SUPERSEDED_NOTICE,
  refusalOf,
  rejectionSchema,
  type FailedItem,
  type RetryState,
} from '../../../core/sync/set-aside.ts';
import { nextToSend } from '../../../core/sync/send-order.ts';
import {
  isolateUnreadable,
  unreadableItems,
  unreadableSchema,
  type Unreadable,
} from '../../../core/sync/unreadable.ts';

const operation = MutationSchema.extend({
  id: z.uuid(),
  domain: z.enum([
    'exercise_log_edit',
    'exercise_log_delete',
    'workout_session_delete',
    'activity_logs',
  ]),
  // #3638: the server's refusals of this change; set aside at MAX_MUTATION_ATTEMPTS.
  rejected: rejectionSchema.optional(),
}).superRefine((change, context) => {
  const schema =
    change.domain === 'activity_logs'
      ? z.object({ id: z.uuid(), deleted: z.literal(true) }).strict()
      : change.domain === 'exercise_log_edit'
        ? z
            .object({
              exerciseLogId: z.uuid(),
              weights: z.array(z.number().min(-100).max(500)).min(1).max(20),
              reps: z.array(z.number().int().min(0).max(100)).min(1).max(20),
              editedAt: EditedAtSchema.optional(),
            })
            .strict()
        : change.domain === 'exercise_log_delete'
          ? z.object({ exerciseLogId: z.uuid(), editedAt: EditedAtSchema.optional() }).strict()
          : z.object({ workoutSessionId: z.uuid() }).strict();
  if (!schema.safeParse(change.payload).success) {
    context.addIssue({ code: 'custom', message: 'Invalid history change.', path: ['payload'] });
  }
});
const saved = z.object({
  version: z.literal(1),
  origin: z.string(),
  userId: z.string(),
  operations: z.array(operation),
  // #4720: changes that stopped parsing, kept as stored (core/sync/unreadable.ts).
  unreadable: z.array(unreadableSchema).default([]),
  // #4726: notices for set-aside changes a newer accepted one replaced, kept until seen.
  setAside: noticesSchema.default([]),
});
export type HistoryOperation = z.infer<typeof operation>;
export type HistoryQueueState = {
  ready: boolean;
  operations: HistoryOperation[];
  unreadable: Unreadable[];
  setAside: string[];
  syncing: boolean;
  error: string | null;
};
const key = 'workout-history-outbox.v1';
export class HistoryOutbox {
  private current: HistoryQueueState = {
    ready: false,
    operations: [],
    unreadable: [],
    setAside: [],
    syncing: false,
    error: null,
  };
  private listeners = new Set<() => void>();
  private generation = 0;
  private writes: Promise<unknown> = Promise.resolve();
  // Writes begun and not yet settled. An enqueue publishes only after its write, so while this is
  // above zero a queue that looks empty may be about to fill (#4356).
  private unsettled = 0;
  private flushing: Promise<void> | null = null;
  constructor(
    private storage: ScopedStorage,
    private connection: AccountConnection,
    private uuid: () => string,
    private invalidate: (change?: HistoryOperation) => void,
    private now: () => number = Date.now,
    // Runs once the server confirms a change and before it leaves the queue, while the change
    // still overlays every view of its day.
    // `superseded`: the server kept a newer copy, so the change must not be laid over one (#5035).
    private confirmed: (change: HistoryOperation, superseded: boolean) => Promise<void> = async () => {},
  ) {}
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  getSnapshot = () => this.current;
  private publish(patch: Partial<HistoryQueueState>) {
    this.current = { ...this.current, ...patch };
    this.listeners.forEach((listener) => listener());
  }
  async initialize() {
    const generation = this.generation;
    try {
      const raw = await this.storage.get(key);
      // One change that no longer parses is set aside on its own; the rest open normally (#4720).
      const data = raw
        ? saved.parse(
            isolateUnreadable(JSON.parse(raw), { operations: operation }, this.now()).value,
          )
        : null;
      if (
        data &&
        (data.origin !== this.connection.origin || data.userId !== this.connection.userId)
      ) {
        throw new Error('Wrong account.');
      }
      if (generation !== this.generation) {
        return;
      }
      this.publish({
        ready: true,
        operations: data?.operations ?? [],
        unreadable: data?.unreadable ?? [],
        setAside: data?.setAside ?? [],
        error: null,
      });
      void this.sync();
    } catch (failure) {
      if (generation === this.generation) {
        this.publish({
          ready: false,
          error: failureNotice(
            'Could not open saved history changes. Existing changes have been preserved.',
            failure,
          ),
        });
      }
    }
  }
  private write(
    change: (operations: HistoryOperation[]) => HistoryOperation[],
    unreadable?: (unreadable: Unreadable[]) => Unreadable[],
    setAside?: (notices: string[]) => string[],
  ) {
    const generation = this.generation;
    this.unsettled++;
    const result = this.writes.then(async () => {
      if (generation !== this.generation) {
        throw new Error('Account changed.');
      }
      const operations = change(this.current.operations);
      const nextUnreadable = unreadable ? unreadable(this.current.unreadable) : this.current.unreadable;
      const notices = setAside ? setAside(this.current.setAside) : this.current.setAside;
      await this.storage.set(
        key,
        JSON.stringify({
          version: 1,
          origin: this.connection.origin,
          userId: this.connection.userId,
          operations,
          unreadable: nextUnreadable,
          setAside: notices,
        }),
      );
      if (generation === this.generation) {
        this.publish({ operations, unreadable: nextUnreadable, setAside: notices, error: null });
      }
    }).finally(() => {
      this.unsettled--;
    });
    this.writes = result.catch(() => undefined);
    return result;
  }
  async enqueue(
    domain: HistoryOperation['domain'],
    date: string,
    payload: Record<string, unknown>,
  ) {
    if (!this.current.ready) {
      throw new Error('Open saved history changes before editing.');
    }
    // Edit time lets the server keep a newer copy over this one (issue 2721). A phone clock outside
    // the stamp's range sends no stamp: the edit still goes up, applied as an unstamped push.
    const now = this.now();
    const change = operation.parse({
      id: this.uuid(),
      domain,
      date,
      payload: EditedAtSchema.safeParse(now).success ? withEditedAt(domain, payload, now) : payload,
    });
    await this.write((operations) => [...operations, change]);
    this.invalidate(change);
    void this.sync();
  }
  sync(): Promise<void> {
    if (this.flushing) {
      return this.flushing;
    }
    // Nothing to upload: a sync would only publish "syncing" twice. Its flush only uploads and sets
    // an error on failure, so there is nothing else to keep.
    if (
      !this.current.ready ||
      !this.current.operations.some((operation) => !deadLettered(operation))
    ) {
      // A write still in flight may be the change about to be queued: wait for it, then decide.
      return this.unsettled ? this.writes.then(() => this.sync()) : Promise.resolve();
    }
    const generation = this.generation;
    this.publish({ syncing: true });
    this.flushing = this.flush(generation).finally(() => {
      if (generation === this.generation) {
        this.flushing = null;
        this.publish({ syncing: false });
      }
    });
    return this.flushing;
  }
  private async flush(generation: number) {
    let refused: unknown;
    try {
      await this.writes;
      // A change set aside (#3638) is passed over. One refused but not yet set aside waits out its
      // back-off (`retryAt`); changes to other records go ahead of it, those to its own wait.
      while (generation === this.generation) {
        const change = nextToSend(this.current.operations, this.now(), sameRecord);
        if (!change) {
          break;
        }
        try {
          await this.upload(change, generation);
        } catch (failure) {
          const refusal = refusalOf(failure);
          if (refusal === null || generation !== this.generation) {
            throw failure;
          }
          const rejected = countRefusal(change.rejected, refusal, this.now());
          await this.write((operations) =>
            operations.map((operation) =>
              operation.id === change.id ? { ...operation, rejected } : operation,
            ),
          );
          if (!deadLettered({ rejected })) {
            refused = failure;
            continue;
          }
          this.invalidate();
        }
      }
      if (refused !== undefined && generation === this.generation) {
        throw refused;
      }
    } catch (failure) {
      if (generation === this.generation) {
        this.publish({
          error: failureNotice(
            'Saved on this phone. History changes will upload when connected; retry if needed.',
            failure,
          ),
        });
      }
    }
  }
  private async upload(change: HistoryOperation, generation: number) {
    const { rejected: _rejected, ...mutation } = change;
    const result = (await this.connection.post('/api/sync/push', {
      mutations: [mutation],
    })) as {
      processed?: number;
      errors?: unknown[];
      warnings?: unknown;
    };
    if (!Array.isArray(result.errors)) {
      throw new Error('Not confirmed.');
    }
    const verdict = readPushAnswer(change, result);
    if (verdict.kind === 'hold') {
      throw new Error(verdict.error);
    }
    if (verdict.kind === 'refused') {
      throw new ChangeRefused(verdict.error);
    }
    if (generation !== this.generation) {
      return;
    }
    if (change.domain === 'activity_logs') {
      const day = z
        .object({ date: z.string(), activityLogs: z.array(z.object({ id: z.string() })) })
        .parse(await this.connection.get('/api/day-log', { date: change.date }));
      if (generation !== this.generation) {
        return;
      }
      if (
        day.date.replace(/\//g, '-') !== change.date.replace(/\//g, '-') ||
        day.activityLogs.some((log) => log.id === change.payload.id)
      ) {
        throw new ChangeRefused('Activity deletion readback not confirmed.');
      }
      this.invalidate(change);
    }
    const superseded = verdict.kind === 'accepted' && verdict.superseded === true;
    await this.confirmed(change, superseded);
    if (generation !== this.generation) {
      return;
    }
    // Set-aside changes to the same exercise log, earlier in the queue, are made obsolete by this
    // accepted one: Retry would put an older value over it, and the screen would show it now.
    let replaced = 0;
    await this.write(
      (operations) => {
        const at = operations.findIndex((operation) => operation.id === change.id);
        const older = new Set(
          operations
            .slice(0, Math.max(at, 0))
            .filter((operation) => deadLettered(operation) && sameLog(operation, change))
            .map((operation) => operation.id),
        );
        replaced = older.size;
        return operations.filter((operation) => operation.id !== change.id && !older.has(operation.id));
      },
      undefined,
      (notices) => {
        const next = replaced ? addNotice(notices, replacedNotice('history change')) : notices;
        return superseded ? addNotice(next, SUPERSEDED_NOTICE) : next;
      },
    );
    this.invalidate();
  }
  // The person has seen the notice.
  async acknowledgeSetAside() {
    if (!this.current.setAside.length) {
      return;
    }
    await this.write((operations) => operations, undefined, () => []);
  }
  // Sync health: the changes set aside, and Retry / Discard for one of them.
  failed(): FailedItem[] {
    return [
      ...this.current.operations
        .filter((operation) => deadLettered(operation))
        .map((operation) =>
          failedItem('history', operation.id, operation.domain, operation.date, operation.rejected!),
        ),
      ...unreadableItems('history', this.current.unreadable),
    ];
  }
  retryState(id: string): RetryState {
    if (this.current.unreadable.some((entry) => entry.id === id)) {
      return 'failing';
    }
    const operation = this.current.operations.find((x) => x.id === id);
    return !operation ? 'synced' : operation.rejected ? 'failing' : 'waiting';
  }
  async retryRejected(id: string) {
    // A newer change to the same log is queued or going up: this one is dropped, not re-sent.
    let replaced = false;
    await this.write(
      (operations) => {
        if (supersededOnRetry(operations, id, sameLog)) {
          replaced = true;
          return operations.filter((operation) => operation.id !== id);
        }
        return operations.map((operation) =>
          operation.id === id && deadLettered(operation)
            ? { ...operation, rejected: undefined }
            : operation,
        );
      },
      undefined,
      (notices) => (replaced ? addNotice(notices, replacedNotice('history change')) : notices),
    );
    if (replaced) {
      this.invalidate();
    }
    await this.sync();
  }
  // Discard: the change leaves the queue, so its overlay goes and the server's copy shows again.
  // `unreadable`: the item is a raw record that could not be read; a good change sharing its id stays.
  async discardRejected(id: string, unreadable = false) {
    await this.write(
      (operations) =>
        unreadable
          ? operations
          : operations.filter((operation) => !(operation.id === id && deadLettered(operation))),
      (entries) => (unreadable ? entries.filter((entry) => entry.id !== id) : entries),
    );
    this.invalidate();
  }
  cancel() {
    this.generation++;
  }
}
// Whether both changes are about the same exercise log (an edit, or a delete of it). A workout
// delete or an activity change matches nothing here, so it never drops another change.
function sameLog(older: HistoryOperation, newer: HistoryOperation) {
  const isLog = (operation: HistoryOperation) =>
    operation.domain === 'exercise_log_edit' || operation.domain === 'exercise_log_delete';
  return (
    isLog(older) &&
    isLog(newer) &&
    typeof newer.payload.exerciseLogId === 'string' &&
    older.payload.exerciseLogId === newer.payload.exerciseLogId
  );
}
// Whether two queued changes touch the same record, so the later must not overtake the earlier. A
// workout delete takes its logs with it, so it is ordered against everything.
function sameRecord(earlier: HistoryOperation, later: HistoryOperation) {
  if (earlier.domain === 'workout_session_delete' || later.domain === 'workout_session_delete') {
    return true;
  }
  const keys = (operation: HistoryOperation) =>
    [operation.payload.exerciseLogId, operation.payload.id].filter(
      (value): value is string => typeof value === 'string',
    );
  const mine = new Set(keys(earlier));
  return keys(later).some((key) => mine.has(key));
}
export function overlayHistory<
  T extends {
    exerciseLogId: string;
    workoutSessionId: string;
    setWeights: number[];
    reps: number[];
    weightKg?: number | null;
    sets?: number | null;
    volume?: number | null;
  },
>(entries: T[], operations: HistoryOperation[]): T[] {
  return entries.flatMap((entry) => {
    let value = entry;
    for (const operation of operations) {
      if (
        operation.domain === 'workout_session_delete' &&
        operation.payload.workoutSessionId === entry.workoutSessionId
      ) {
        return [];
      }
      if (operation.payload.exerciseLogId !== entry.exerciseLogId) {
        continue;
      }
      if (operation.domain === 'exercise_log_delete') {
        return [];
      }
      if (operation.domain === 'exercise_log_edit') {
        const weights = operation.payload.weights as number[];
        value = {
          ...value,
          setWeights: weights,
          reps: operation.payload.reps as number[],
          // The stored volume described the old sets; an edited entry is re-priced on read.
          ...('volume' in value ? { volume: null } : {}),
          // As the day log derives them from the edited sets (#3880): the first set's weight and
          // the set count, so the card doesn't show the old top weight beside the new volume.
          ...('weightKg' in value ? { weightKg: weights[0] ?? null } : {}),
          ...('sets' in value ? { sets: weights.length || null } : {}),
        };
      }
    }
    return [value];
  });
}
