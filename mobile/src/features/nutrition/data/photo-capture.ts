// #4457. Saving a photo takes a moment, and Log Food can be closed in that moment. A plain function
// so a test can drive the ordering without a screen; the sheet passes its own `abandoned` flag.

// Every opening of Log Food shares one draft key, and the phone's storage runs writes in order. So
// a closed sheet's late discard can land after a reopened sheet's fresh save and remove it. The
// store keeps no id on a draft, so each write takes a count here: a discard goes ahead only while
// no later write to that key has been issued.
const writes = new Map<string, number>();

/** Notes a write to `key` and returns whether it is still the latest one. */
export function claimDraft(key: string): () => boolean {
  const mine = (writes.get(key) ?? 0) + 1;
  writes.set(key, mine);
  return () => writes.get(key) === mine;
}

/**
 * Saves a captured photo as the retry draft. Returns true when the sheet is still open and the
 * photo is saved, so the caller may go on to show and analyse it. Returns false when the sheet was
 * closed before or during the save: nothing is left saved and the caller does nothing more, so no
 * analysis starts for a photo the person walked away from. A save that fails after the close is
 * dropped; one that fails on an open sheet is thrown for the caller to show.
 */
export async function saveCapturedPhoto(opts: {
  key: string;
  save: () => Promise<void>;
  discard: () => Promise<void>;
  abandoned: () => boolean;
}): Promise<boolean> {
  if (opts.abandoned()) return false;
  const latest = claimDraft(opts.key);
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
