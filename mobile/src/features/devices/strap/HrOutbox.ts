import { z } from 'zod';
import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';
import type { AccountConnection } from '../../account/session.ts';
import { ApiError, isValidationRejection } from '../../account/api/client.ts';
import { MAX_RR_PER_SAMPLE } from '@trainingai/shared/devices/hr-sample-limits';
import { reportError } from '../../../core/reporting/index.ts';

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
const saved = z.object({
  version: z.literal(1),
  origin: z.string(),
  userId: z.string(),
  samples: z.array(sample),
  // Older saved copies have none: absent reads as zero.
  cut: z.number().int().nonnegative().default(0),
});

export class HrOutbox {
  private samples: StrapSample[] = [];
  private loaded: Promise<void> | null = null;
  private writes: Promise<unknown> = Promise.resolve();
  private uploading: Promise<void> | null = null;
  private refused = 0;
  private cut = 0;
  constructor(
    private storage: ScopedStorage,
    private connection: Pick<AccountConnection, 'origin' | 'userId' | 'post'>,
    private onUploaded: () => void = () => {},
  ) {}

  private load() {
    return (this.loaded ??= (async () => {
      const raw = await this.storage.get(key).catch(() => null);
      const parsed = raw ? saved.safeParse(JSON.parse(raw)) : null;
      // Another account's samples are never uploaded as this one's.
      if (
        parsed?.success &&
        parsed.data.origin === this.connection.origin &&
        parsed.data.userId === this.connection.userId
      )
      {
        this.samples = [...parsed.data.samples, ...this.samples];
        this.cut += parsed.data.cut;
      }
    })().catch(() => {}));
  }

  private save() {
    const result = this.writes.then(() =>
      this.storage.set(
        key,
        JSON.stringify({
          version: 1,
          origin: this.connection.origin,
          userId: this.connection.userId,
          samples: this.samples,
          cut: this.cut,
        }),
      ),
    );
    this.writes = result.catch(() => undefined);
    return result;
  }

  /** Which account this outbox saves for. */
  get account() {
    return JSON.stringify([this.connection.origin, this.connection.userId]);
  }

  pending() {
    return this.samples.length;
  }

  /**
   * Samples the server refused for good (a 400 or 413) and this outbox dropped. Data & Sync shows
   * the count beside the other things that could not be saved (#4350). It goes back to zero after
   * the next clean upload: a pass that sent something, dropped nothing, and emptied the queue (#4373).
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

  /** Saves the samples on the phone. Resolves once they are written. */
  async append(samples: StrapSample[]) {
    if (!samples.length) return;
    await this.load();
    this.samples.push(...samples);
    if (this.samples.length > MAX_SAVED_SAMPLES) {
      const over = this.samples.length - MAX_SAVED_SAMPLES;
      this.samples.splice(0, over);
      this.cut += over;
    }
    await this.save();
  }

  /** Uploads everything saved, oldest first. Stops at the first failure and keeps the rest. */
  sync(): Promise<void> {
    return (this.uploading ??= this.upload().finally(() => {
      this.uploading = null;
    }));
  }

  private async upload() {
    await this.load();
    let sent = false;
    let dropped = false;
    let stopped = false;
    // Counted before this pass: a cut that lands during it belongs to the next one.
    const cutBefore = this.cut;
    while (this.samples.length) {
      const batch = this.samples.slice(0, UPLOAD_BATCH);
      try {
        await this.connection.post('/api/hr-ingest', { samples: batch });
        sent = true;
      } catch (error) {
        // A 400 or 413 would fail the same way forever; dropping it keeps the queue moving. The
        // route already filters implausible values per sample, so this is a malformed batch. It is
        // counted, so Data & Sync can say the strap lost some samples rather than staying silent.
        if (!(isValidationRejection(error) || (error instanceof ApiError && error.status === 413))) {
          stopped = true;
          break;
        }
        this.refused += batch.length;
        dropped = true;
      }
      // By identity: an append during the upload may have trimmed the head already.
      const done = new Set(batch);
      this.samples = this.samples.filter((x) => !done.has(x));
      await this.save().catch((failure) => reportError(failure, { apiPath: '/api/hr-ingest' }));
    }
    if (sent && !dropped && !stopped) {
      this.refused = 0;
      if (cutBefore > 0) {
        this.cut -= cutBefore;
        await this.save().catch((failure) => reportError(failure, { apiPath: '/api/hr-ingest' }));
      }
    }
    if (sent) this.onUploaded();
  }
}
