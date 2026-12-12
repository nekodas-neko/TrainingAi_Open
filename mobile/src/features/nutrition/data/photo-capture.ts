// #4457. Saving a photo takes a moment, and Log Food can be closed in that moment. A plain function
// so a test can drive the ordering without a screen; the sheet passes its own `abandoned` flag.

export { claimDraft, draftAccount } from '../../workouts/data/draft-claims';
import { claimDraft } from '../../workouts/data/draft-claims';

/**
 * Saves a captured photo as the retry draft. Returns true when the sheet is still open and the
 * photo is saved, so the caller may go on to show and analyse it. Returns false when the sheet was
 * closed before or during the save: nothing is left saved and the caller does nothing more, so no
 * analysis starts for a photo the person walked away from. A save that fails after the close is
 * dropped; one that fails on an open sheet is thrown for the caller to show.
 */
export async function saveCapturedPhoto(opts: {
  key: string;
  account: string;
  save: () => Promise<void>;
  discard: () => Promise<void>;
  abandoned: () => boolean;
}): Promise<boolean> {
  if (opts.abandoned()) return false;
  const latest = claimDraft(opts.key, opts.account);
  const discard = async () => {
    if (latest()) await opts.discard();
  };
  try {
    await opts.save();
  } catch (cause) {
    if (!opts.abandoned()) throw cause;
    await discard().catch(() => undefined);
    return false;
  }
  if (opts.abandoned()) {
    await discard();
    return false;
  }
  return true;
}
