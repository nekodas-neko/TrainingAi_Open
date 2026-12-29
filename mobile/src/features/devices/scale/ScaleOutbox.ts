import { z } from 'zod';
import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';
import type { AccountConnection } from '../../account/session.ts';
import { ApiError, isValidationRejection } from '../../account/api/client.ts';
import { MAX_MUTATION_ATTEMPTS } from '@trainingai/shared/sync/push-retry';
import { loadSavedQueue, type SafeLoadOptions } from '../../../core/sync/safe-queue-load.ts';
import {
  countRefusal,
  deadLettered,
  failedItem,
  rejectionSchema,
  type FailedItem,
  type RetryState,
} from '../../../core/sync/set-aside.ts';

// A weigh-in is saved on the phone first, then sent to `/api/scale-ble/samples`, the route the
// current app's scale service posts to. The server bands it against the account's last confirmed
// weight and computes body composition; this only carries what the scale said and reports the
// verdict. Unlike the service, each reading carries the moment it was captured, so one sent after a
// signal outage is filed on the day it was taken rather than the day it got through.
const key = 'scale-outbox.v1';
export const MAX_SAVED_READINGS = 50;

// Why the server left a weigh-in out for its time: older than it keeps, or dated ahead of it.
const refusal = z.enum(['old', 'ahead']);
export type ScaleRefusal = z.infer<typeof refusal>;
const refusalCodes: Record<string, ScaleRefusal> = { measured_at_old: 'old', measured_at_ahead: 'ahead' };
// The time is the scale's own for a stored reading and the phone's for a live one, so either clock
// may be the wrong one. A reading keeps that time, so correcting the clock does not correct it.
const refusedWords: Record<ScaleRefusal, string> = {
  old: "Dated too long ago to file: the scale's or the phone's clock may be wrong. Discard removes it.",
  ahead: "Dated ahead: the scale's or the phone's clock was wrong. Once that time has passed, Retry files it at that wrong time. Discard removes it.",
};
const reading = z.object({
  rawHex: z.string(),
  weightKg: z.number(),
  impedanceOhmsA: z.number().int(),
  impedanceOhmsB: z.number().int(),
  measuredAt: z.string(),
  // The server's refusals of this reading (400, 413), counted until it is set aside (#4719).
  rejected: rejectionSchema.optional(),
  // Refused for its time (#5012), to word it in Sync health once it is set aside.
  refused: refusal.optional(),
});
export type ScaleReading = z.infer<typeof reading>;
const saved = z.object({
  version: z.literal(1),
  origin: z.string(),
  userId: z.string(),
  readings: z.array(reading),
  // Readings the 50-reading cap dropped while the phone could not upload. Absent reads as zero.
  cut: z.number().int().nonnegative().default(0),
});

/** The route's answer. Fields beyond `status` are read leniently: an older deploy omits some. */
const verdictSchema = z.object({
  status: z.enum(['confirmed', 'pending', 'dismissed']),
  weightKg: z.number().optional(),
  compositionSkipped: z.boolean().optional(),
  compositionSkippedReason: z.enum(['impedance', 'profile']).nullable().optional(),
  isAdditionalReadingForDay: z.boolean().optional(),
});
export type ScaleVerdict = z.infer<typeof verdictSchema>;

/** What happened to one saved reading when it was sent. */
export type ScaleOutcome =
  | { kind: 'verdict'; reading: ScaleReading; verdict: ScaleVerdict }
  /** The server refused it (a 400 or 413: counted, set aside after repeated refusals), or filed it with an answer we cannot read. */
  | { kind: 'rejected'; reading: ScaleReading }
  /** Not stored: its time is outside what the server takes. It is on the phone, in Sync health. */
  | { kind: 'refused'; reading: ScaleReading };

/** What names one saved reading in Sync health: the moment the scale captured it, plus its frame. */
const idOf = (r: ScaleReading) => `${r.measuredAt}|${r.rawHex}`;
/** The reading as the route takes it: what the server said about it stays on the phone. */
const bodyOf = ({ rejected: _rejected, refused: _refused, ...rest }: ScaleReading) => rest;

export class ScaleOutbox {
  private readings: ScaleReading[] = [];
  private cut = 0;
  /** True once the saved queue has been read, so what is in memory can be written without loss. */
  private durable = false;
  /** Readings taken before the first good read; they are written as soon as it succeeds. */
  private heldInMemory = false;
  private loaded: Promise<void> | null = null;
  private writes: Promise<unknown> = Promise.resolve();
  private uploading: Promise<void> | null = null;
  constructor(
    private storage: ScopedStorage,
    private connection: Pick<AccountConnection, 'origin' | 'userId' | 'post'>,
    private onOutcome: (outcome: ScaleOutcome) => void = () => {},
    private options: SafeLoadOptions = {},
  ) {}

  /**
   * Reads what was saved, once. A read that keeps failing leaves the outbox unloaded (the next call
   * tries again) so a save can never replace readings that were not read (#4719).
   */
  private load(): Promise<void> {
    if (!this.loaded) {
      const attempt: Promise<void> = (async () => {
        const data = await loadSavedQueue(this.storage, key, saved, this.options);
        this.heldInMemory = this.readings.length > 0;
        this.durable = true;
        // Another account's weigh-ins are never filed as this one's.
        if (data && data.origin === this.connection.origin && data.userId === this.connection.userId) {
          this.readings = [...data.readings, ...this.readings];
          this.cut += data.cut;
          this.applyCap();
        }
      })();
      this.loaded = attempt;
      attempt.catch(() => {
        if (this.loaded === attempt) this.loaded = null;
      });
    }
    return this.loaded;
  }

  private applyCap() {
    if (this.readings.length <= MAX_SAVED_READINGS) return;
    const over = this.readings.length - MAX_SAVED_READINGS;
    this.readings.splice(0, over);
    this.cut += over;
  }

  /** Writes the queue, after a good read of what was there. Rejects when it could not be read. */
  private async save() {
    await this.load();
    const result = this.writes.then(() =>
      this.storage.set(
        key,
        JSON.stringify({
          version: 1,
          origin: this.connection.origin,
          userId: this.connection.userId,
          readings: this.readings,
          cut: this.cut,
        }),
      ),
    );
    this.writes = result.catch(() => undefined);
    // What was held in memory is on disk now; the next sync need not write it again.
    void result.then(() => { this.heldInMemory = false; }, () => {});
    return result;
  }

  /** Reads the saved queue without sending it, so it can be counted (#4721). */
  open(): Promise<void> {
    return this.load();
  }

  /** Which account this outbox files for. */
  get account() {
    return JSON.stringify([this.connection.origin, this.connection.userId]);
  }

  /** Readings still on their way up; a set-aside one is not (Sync health lists it). */
  pending() {
    return this.readings.filter((x) => !deadLettered(x)).length;
  }

  /**
   * Readings taken while the saved queue could not be read. They are held in memory only, so a
   * force-stop loses them; Data & Sync and the scale result say so until a read works (#4719).
   */
  unsaved() {
    return this.durable ? 0 : this.readings.length;
  }

  /** Readings the 50-reading cap dropped, until the next clean upload empties the queue (#4719). */
  cutReadings() {
    return this.cut;
  }

  /**
   * Saves the reading on the phone. Resolves once it is written, or, when the saved queue cannot be
   * read, once it is held in memory to be written with the rest after a later good read.
   */
  async append(next: ScaleReading) {
    this.readings.push(next);
    this.applyCap();
    await this.save().catch(() => {});
  }

  private failure: unknown = null;

  /** What the last send stopped on, or null. */
  lastFailure() {
    return this.failure;
  }

  /** Sends everything saved, oldest first. Stops at the first network failure and keeps the rest. */
  sync(): Promise<void> {
    return (this.uploading ??= this.upload().finally(() => {
      this.uploading = null;
    }));
  }

  private async upload() {
    try {
      await this.load();
    } catch {
      return;
    }
    // The read works again: write what was held in memory, which clears the "not saved" note.
    if (this.heldInMemory) {
      await this.save().then(
        () => {
          this.heldInMemory = false;
        },
        () => {},
      );
    }
    let stopped = false;
    this.failure = null;
    for (const next of [...this.readings]) {
      // Set aside, or still waiting out the back-off after a refusal.
      if (deadLettered(next) || (next.rejected?.retryAt ?? 0) > this.now()) continue;
      let outcome: ScaleOutcome;
      try {
        const body = await this.connection.post('/api/scale-ble/samples', bodyOf(next));
        const verdict = verdictSchema.safeParse(body);
        // A 200 we cannot read was still filed; asking again would only file it twice.
        outcome = verdict.success
          ? { kind: 'verdict', reading: next, verdict: verdict.data }
          : { kind: 'rejected', reading: next };
      } catch (error) {
        const refused = error instanceof ApiError && error.status === 400 ? refusalCodes[error.code ?? ''] : undefined;
        if (refused) {
          // A time that is too old stays too old. One a little ahead (a phone clock running fast) has passed
          // by a later try, so that one is counted and tried again before it is set aside.
          const error = `push rejected: ${refused}`;
          const rejected =
            refused === 'ahead'
              ? countRefusal(next.rejected, error, this.now())
              : { error, at: this.now(), attempts: MAX_MUTATION_ATTEMPTS };
          this.readings = this.readings.map((x) => (x === next ? { ...next, refused, rejected } : x));
          await this.save().catch(() => {});
          if (deadLettered({ rejected })) this.onOutcome({ kind: 'refused', reading: next });
          else stopped = true;
          continue;
        }
        // A 400 or 413 is about this reading. It is counted and kept; after repeated refusals it is
        // set aside for Sync health's Retry or Discard instead of being lost (#4719).
        const status =
          isValidationRejection(error) || (error instanceof ApiError && error.status === 413)
            ? (error as ApiError).status
            : null;
        if (status === null) {
          this.failure = error;
          stopped = true;
          break;
        }
        const rejected = countRefusal(next.rejected, `push rejected: HTTP ${status}`, this.now());
        this.readings = this.readings.map((x) => (x === next ? { ...next, refused: undefined, rejected } : x));
        await this.save().catch(() => {});
        this.onOutcome({ kind: 'rejected', reading: next });
        stopped = true;
        continue;
      }
      this.readings = this.readings.filter((x) => x !== next);
      await this.save().catch(() => {});
      this.onOutcome(outcome);
    }
    // The cap's note clears with the next pass that left nothing waiting.
    if (!stopped && this.cut > 0 && this.readings.length === 0) {
      this.cut = 0;
      await this.save().catch(() => {});
    }
  }

  private now() {
    return (this.options.now ?? Date.now)();
  }

  /** True while this reading waits for its next try because its date is ahead of the server's time (#5062). */
  waitingAhead(reading: ScaleReading) {
    return this.readings.some((x) => idOf(x) === idOf(reading) && x.refused === 'ahead' && !deadLettered(x));
  }

  /** Readings the server refused again and again, for Sync health. */
  failed(): FailedItem[] {
    return this.readings
      .filter((x) => deadLettered(x))
      .map((x) => {
        const item = failedItem('scale', idOf(x), 'scale_reading', '', x.rejected!);
        // Left out for its time: say why. One too old had a single answer, so no count of attempts.
        if (!x.refused) return item;
        return { ...item, error: refusedWords[x.refused], attempts: x.refused === 'old' ? 0 : item.attempts };
      });
  }
  retryState(id: string): RetryState {
    const found = this.readings.find((x) => idOf(x) === id);
    if (!found) return 'synced';
    // A date-ahead reading keeps its count over a Retry (#5062): it is failing only once set aside again.
    if (found.refused === 'ahead') return deadLettered(found) ? 'failing' : 'waiting';
    return found.rejected ? 'failing' : 'waiting';
  }
  // Retry never has a newer reading to yield to (#4736): the route files every reading as its own
  // archive row, and the day's weight is the lowest reading whatever order they arrive in
  // (`applyScaleReadingToBodyMetrics`), so a set-aside weigh-in sent after a later one replaces
  // nothing. That is why this does not go through `supersededOnRetry`; a test holds it.
  async retryRejected(id: string) {
    await this.load();
    this.readings = this.readings.map((x) =>
      idOf(x) !== id || !deadLettered(x)
        ? x
        : x.refused === 'ahead'
          ? // One more refusal of its date sets it aside again at once, so it never drops out of Sync
            // health, with its reason and Discard, while its date is still ahead (#5062).
            { ...x, rejected: { ...x.rejected!, attempts: MAX_MUTATION_ATTEMPTS - 1, retryAt: undefined } }
          : { ...x, rejected: undefined, refused: undefined },
    );
    await this.save();
    await this.sync();
  }
  /** Discard: the reading leaves the phone. Nothing on the server is touched. */
  async discardRejected(id: string) {
    await this.load();
    this.readings = this.readings.filter((x) => !(idOf(x) === id && deadLettered(x)));
    await this.save();
  }
}
