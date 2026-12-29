import { z } from 'zod';
import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';
import type { AccountConnection } from '../../account/session.ts';
import { ApiError, isValidationRejection } from '../../account/api/client.ts';
import { MAX_MUTATION_ATTEMPTS } from '@trainingai/shared/sync/push-retry';
import { formatCount } from '@trainingai/shared/format/number';
import { MAX_RR_PER_SAMPLE } from '@trainingai/shared/devices/hr-sample-limits';
import { reportError } from '../../../core/reporting/index.ts';
import { loadSavedQueue, type SafeLoadOptions } from '../../../core/sync/safe-queue-load.ts';
import {
  countRefusal,
  deadLettered,
  failedItem,
  rejectionSchema,
  type FailedItem,
  type Rejection,
  type RetryState,
} from '../../../core/sync/set-aside.ts';

// Strap samples are saved on the phone first, then sent to `/api/hr-ingest`, the route the current
// app's strap service posts to. The server stores them in `oura_heartrate` as `chest_strap` and
// `rr_intervals`, so the workout recap and per-set HR compute exactly as they do today.
const key = 'strap-hr-outbox.v1';
/** Four hours at 1 Hz. A longer outage drops the oldest samples first. */
export const MAX_SAVED_SAMPLES = 14_400;
/** Well under the route's 2,000-sample and 512 KB limits. */
export const UPLOAD_BATCH = 500;

const sample = z.object({
  at: z.number().int().nonnegative(),
  bpm: z.number().int(),
  rr: z.array(z.number().int()).max(MAX_RR_PER_SAMPLE),
});
export type StrapSample = z.infer<typeof sample>;
// A batch the server refused (a 400 or 413), kept with its count of refusals (#4719). Until it is
// set aside it is retried on later uploads; once set aside it waits for Sync health's Retry/Discard.
// With a `reason` it holds the samples the server left out of an accepted batch for their time
// (#5008): one entry per reason, set aside at once, since sending them again changes nothing soon.
const reasonSchema = z.enum(['old', 'ahead']);
type Reason = z.infer<typeof reasonSchema>;
const heldBatch = z.object({
  id: z.string(),
  samples: z.array(sample),
  rejected: rejectionSchema,
  reason: reasonSchema.optional(),
});
type HeldBatch = { id: string; samples: StrapSample[]; rejected: Rejection; reason?: Reason };
// `/api/hr-ingest`'s count of what it left out. A server from before #5008 sends neither.
const count = z.number().int().nonnegative().catch(0);
const answerSchema = z.object({ refusedOld: count, refusedFuture: count }).catch({ refusedOld: 0, refusedFuture: 0 });
function refusedWords(reason: Reason, samples: number) {
  const [what, it] =
    samples === 1 ? ['1 sample is', 'it'] : [`${formatCount(samples)} samples are`, 'them'];
  // A sample keeps the time the phone's clock gave it, so correcting the clock does not correct the sample.
  return reason === 'old'
    ? `${what} older than the server keeps. Discard removes ${it}.`
    : `${what} dated ahead: the phone's clock was wrong. Once that time has passed, Retry saves ${it} at that wrong time. Discard removes ${it}.`;
}
const saved = z.object({
  version: z.literal(1),
  origin: z.string(),
  userId: z.string(),
  samples: z.array(sample),
  // Older saved copies have none: absent reads as zero.
  cut: z.number().int().nonnegative().default(0),
  held: z.array(heldBatch).default([]),
});

export class HrOutbox {
  private samples: StrapSample[] = [];
  private loaded: Promise<void> | null = null;
  private writes: Promise<unknown> = Promise.resolve();
  private uploading: Promise<void> | null = null;
  private refused = 0;
  private cut = 0;
  private held: HeldBatch[] = [];
  /** True once the saved queue has been read, so what is in memory can be written without loss. */
  private durable = false;
  /** Samples taken before the first good read; they are written as soon as it succeeds. */
  private heldInMemory = false;
  constructor(
    private storage: ScopedStorage,
    private connection: Pick<AccountConnection, 'origin' | 'userId' | 'post'>,
    private onUploaded: () => void = () => {},
    private options: SafeLoadOptions = {},
  ) {}

  /**
   * Reads what was saved, once. A read that keeps failing leaves the outbox unloaded (the next call
   * tries again) so a save can never replace samples that were not read (#4719).
   */
  private load(): Promise<void> {
    if (!this.loaded) {
      const attempt: Promise<void> = (async () => {
        const data = await loadSavedQueue(this.storage, key, saved, this.options);
        this.heldInMemory = this.samples.length > 0;
        this.durable = true;
        // Another account's samples are never uploaded as this one's.
        if (data && data.origin === this.connection.origin && data.userId === this.connection.userId) {
          this.samples = [...data.samples, ...this.samples];
          this.cut += data.cut;
          this.held = [...data.held, ...this.held];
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

  /**
   * Refused batches count inside the cap too: they are on the phone and grow while the server keeps
   * refusing. What was left out for its time has its own cap (`keepRefused`), so a late backlog and
   * the recording in progress never push each other out.
   */
  private heldSamples() {
    return this.held.reduce((sum, batch) => sum + (batch.reason ? 0 : batch.samples.length), 0);
  }

  /** Over the cap, the oldest samples go first: refused batches (older than the queue), then the queue. Counted in `cut`. */
  private applyCap() {
    let over = this.samples.length + this.heldSamples() - MAX_SAVED_SAMPLES;
    if (over <= 0) return;
    this.cut += over;
    while (over > 0) {
      const index = this.held.findIndex((x) => !x.reason);
      if (index < 0) break;
      const batch = this.held[index];
      if (batch.samples.length <= over) {
        over -= batch.samples.length;
        this.held.splice(index, 1);
      } else {
        this.held[index] = { ...batch, samples: batch.samples.slice(over) };
        over = 0;
      }
    }
    if (over > 0) this.samples.splice(0, over);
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
          samples: this.samples,
          cut: this.cut,
          held: this.held,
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

  /** Which account this outbox saves for. */
  get account() {
    return JSON.stringify([this.connection.origin, this.connection.userId]);
  }

  /** Samples still on their way up; a set-aside batch is not (Sync health lists it). */
  pending() {
    return (
      this.samples.length +
      this.held.reduce((sum, batch) => sum + (deadLettered(batch) ? 0 : batch.samples.length), 0)
    );
  }

  /**
   * Samples taken while the saved queue could not be read. They are held in memory only, so a
   * force-stop loses them; Data & Sync says so until a read works (#4719).
   */
  unsavedSamples() {
    return this.durable ? 0 : this.samples.length;
  }

  /**
   * Samples a person discarded from Sync health after the server refused them (a 400 or 413).
   * Data & Sync shows the count beside the other things that could not be saved (#4350). It goes
   * back to zero after the next clean upload: a pass that sent something, dropped nothing, and
   * emptied the queue (#4373). Refused batches are kept, not dropped, until discarded (#4719).
   */
  refusedSamples() {
    return this.refused;
  }

  /**
   * Samples the four-hour cap cut from the front of the queue while the phone could not upload
   * (#4565). Saved with the queue, so it survives a restart, and cleared with the refused count: by
   * the next clean upload that empties the queue.
   */
  cutSamples() {
    return this.cut;
  }

  /**
   * Saves the samples on the phone. Resolves once they are written, or, when the saved queue cannot
   * be read, once they are held in memory to be written with the rest after a later good read.
   */
  async append(samples: StrapSample[]) {
    if (!samples.length) return;
    this.samples.push(...samples);
    this.applyCap();
    await this.save().catch(() => {});
  }

  /** Uploads everything saved, oldest first. Stops at the first failure and keeps the rest. */
  sync(): Promise<void> {
    return (this.uploading ??= this.upload().finally(() => {
      this.uploading = null;
    }));
  }

  private now() {
    return (this.options.now ?? Date.now)();
  }

  /**
   * Posts one batch. Answers with the samples the server left out for their time, which it did not store.
   * `needCounts`: an answer without the counts, from a server before #5008, says nothing about them.
   */
  private async send(batch: StrapSample[], needCounts = false): Promise<Record<Reason, StrapSample[]>> {
    const body = await this.connection.post('/api/hr-ingest', { samples: batch });
    if (needCounts && !(body && typeof body === 'object' && 'refusedOld' in body && 'refusedFuture' in body))
      throw new Error('the server did not say what it stored');
    const answer = answerSchema.parse(body);
    // The server refuses by time alone, so its counts name the oldest and the newest of the batch.
    const byTime = [...batch].sort((a, b) => a.at - b.at);
    return {
      old: byTime.slice(0, answer.refusedOld),
      ahead: byTime.slice(Math.max(answer.refusedOld, byTime.length - answer.refusedFuture)),
    };
  }

  /** Sets aside what `send` left out. Past the cap the oldest go, counted with the dropped samples. */
  private keepRefused(left: Record<Reason, StrapSample[]>) {
    let kept = false;
    for (const reason of reasonSchema.options) {
      if (!left[reason].length) continue;
      kept = true;
      const id = `refused-${reason}`;
      const samples = [...(this.held.find((x) => x.id === id)?.samples ?? []), ...left[reason]].sort(
        (a, b) => a.at - b.at,
      );
      const over = Math.max(0, samples.length - MAX_SAVED_SAMPLES);
      this.refused += over;
      const entry: HeldBatch = {
        id,
        reason,
        samples: samples.slice(over),
        rejected: { error: `push rejected: ${reason}`, at: this.now(), attempts: MAX_MUTATION_ATTEMPTS },
      };
      this.held = [...this.held.filter((x) => x.id !== id), entry];
    }
    return kept;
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
    let sent = false;
    let dropped = false;
    let stopped = false;
    this.failure = null;
    // Counted before this pass: a cut that lands during it belongs to the next one.
    const cutBefore = this.cut;
    const persist = () =>
      this.save().catch((failure) => reportError(failure, { apiPath: '/api/hr-ingest' }));
    const isRefusal = (error: unknown) =>
      isValidationRejection(error) || (error instanceof ApiError && error.status === 413);
    // Batches the server refused earlier, once their back-off is over; set-aside ones wait for a person.
    for (const batch of [...this.held]) {
      if (deadLettered(batch) || (batch.rejected.retryAt ?? 0) > this.now()) continue;
      try {
        const left = await this.send(batch.samples);
        sent = true;
        this.held = this.held.filter((x) => x.id !== batch.id);
        if (this.keepRefused(left)) dropped = true;
      } catch (error) {
        if (!isRefusal(error)) {
          this.failure = error;
          stopped = true;
          break;
        }
        const rejected = countRefusal(batch.rejected, `push rejected: HTTP ${(error as ApiError).status}`, this.now());
        this.held = this.held.map((x) => (x.id === batch.id ? { ...x, rejected } : x));
        dropped = true;
      }
      await persist();
    }
    while (!stopped && this.samples.length) {
      const batch = this.samples.slice(0, UPLOAD_BATCH);
      let refusal: number | null = null;
      let left: Record<Reason, StrapSample[]> | null = null;
      try {
        left = await this.send(batch);
        sent = true;
      } catch (error) {
        // A 400 or 413 would fail the same way forever, so the batch leaves the queue and the
        // samples behind it upload. It is kept, counted, and set aside for Sync health after
        // repeated refusals, never dropped silently (#4350, #4719).
        if (!isRefusal(error)) {
          this.failure = error;
          stopped = true;
          break;
        }
        refusal = (error as ApiError).status;
        dropped = true;
      }
      // By identity: an append during the upload may have trimmed the head already.
      const done = new Set(batch);
      this.samples = this.samples.filter((x) => !done.has(x));
      // Written by the same save that takes them off the queue, so they are never in neither.
      if (left && this.keepRefused(left)) dropped = true;
      if (refusal !== null)
        this.held.push({
          id: `${batch[0].at}:${batch.length}`,
          samples: batch,
          rejected: countRefusal(undefined, `push rejected: HTTP ${refusal}`, this.now()),
        });
      await persist();
    }
    if (sent && !dropped && !stopped) {
      this.refused = 0;
      if (cutBefore > 0) {
        this.cut -= cutBefore;
        await persist();
      }
    }
    if (sent) this.onUploaded();
  }

  private failure: unknown = null;

  /** What the last send stopped on, or null. */
  lastFailure() {
    return this.failure;
  }

  /** Batches the server refused again and again, for Sync health. */
  failed(): FailedItem[] {
    return this.held
      .filter((batch) => deadLettered(batch))
      .map((batch) => {
        const item = failedItem('strap', batch.id, 'strap_samples', '', batch.rejected);
        // Left out for their time: say how many and why. No count of attempts, there was one answer.
        return batch.reason
          ? { ...item, error: refusedWords(batch.reason, batch.samples.length), attempts: 0 }
          : item;
      });
  }
  retryState(id: string): RetryState {
    const found = this.held.find((x) => x.id === id);
    return !found ? 'synced' : deadLettered(found) ? 'failing' : 'waiting';
  }
  // Retry never has a newer batch to yield to (#4736): `/api/hr-ingest` stores each sample by its
  // timestamp, and a batch sent again carries the same readings, so a set-aside batch sent after a
  // later one replaces nothing with something else. That is why this does not go through `supersededOnRetry`; a test
  // holds it.
  async retryRejected(id: string) {
    await this.load();
    // Back to the front of the queue as a fresh upload.
    const batch = this.held.find((x) => x.id === id && deadLettered(x));
    if (batch?.reason) return this.resend(batch);
    if (batch) {
      this.held = this.held.filter((x) => x !== batch);
      this.samples = [...batch.samples, ...this.samples];
      this.applyCap();
    }
    await this.save();
    await this.sync();
  }
  /**
   * Retry for samples left out for their time. They are sent from where they are held, not through
   * the queue, so only what the server stores leaves the phone and a full queue cannot cut them.
   */
  private async resend(entry: HeldBatch) {
    const samples = entry.samples;
    let sent = false;
    let stoppedOn: unknown = null;
    for (let from = 0; from < samples.length; from += UPLOAD_BATCH) {
      const batch = samples.slice(from, from + UPLOAD_BATCH);
      let left: Record<Reason, StrapSample[]>;
      try {
        left = await this.send(batch, true);
      } catch (error) {
        stoppedOn = error;
        break;
      }
      const refused = new Set([...left.old, ...left.ahead]);
      const stored = new Set(batch.filter((x) => !refused.has(x)));
      if (!stored.size) continue;
      sent = true;
      this.held = this.held
        .map((x) => (x.id === entry.id ? { ...x, samples: x.samples.filter((y) => !stored.has(y)) } : x))
        .filter((x) => x.samples.length);
      await this.save();
    }
    if (sent) this.onUploaded();
    await this.sync();
    if (stoppedOn) this.failure = stoppedOn;
  }
  /** Discard: the batch leaves the phone and counts as dropped. Nothing on the server is touched. */
  async discardRejected(id: string) {
    await this.load();
    const batch = this.held.find((x) => x.id === id && deadLettered(x));
    if (batch) {
      this.held = this.held.filter((x) => x !== batch);
      this.refused += batch.samples.length;
    }
    await this.save();
  }
}
