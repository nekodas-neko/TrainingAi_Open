// #4446. A barcode lookup can answer after the person has left Log Food. A plain function so a test
// can drive it without a screen; the sheet passes its own `abandoned` flag, as the photo path does.
import type { Food, Scan } from './models.ts';

type Found = { saved: Food } | { scan: Scan };

/**
 * Runs `resolve`, then hands the answer to `onSaved` or `onScan`, or a failure to `onError`. Once
 * `abandoned()` is true nothing is handed on: the answer or the failure is dropped. `settled` runs
 * last either way, to clear the busy flag and the stage line.
 */
export async function settleBarcodeLookup(opts: {
  resolve: () => Promise<Found>;
  abandoned: () => boolean;
  onSaved: (food: Food) => void;
  onScan: (scan: Scan) => void;
  onError: (cause: unknown) => void;
  settled: () => void;
}): Promise<void> {
  try {
    const found = await opts.resolve();
    if (opts.abandoned()) return;
    if ('saved' in found) {
      // Free the sheet first: the pick refuses to run while it is busy.
      opts.settled();
      opts.onSaved(found.saved);
      return;
    }
    opts.onScan(found.scan);
  } catch (cause) {
    if (!opts.abandoned()) opts.onError(cause);
  } finally {
    opts.settled();
  }
}
