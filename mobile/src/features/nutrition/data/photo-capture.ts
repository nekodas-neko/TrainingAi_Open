// #4457. Saving a photo takes a moment, and Log Food can be closed in that moment. A plain function
// so a test can drive the ordering without a screen; the sheet passes its own `abandoned` flag.

/**
 * Saves a captured photo as the retry draft. Returns true when the sheet is still open and the
 * photo is saved, so the caller may go on to show and analyse it. Returns false when the sheet was
 * closed before or during the save: nothing is left saved and the caller does nothing more, so no
 * analysis starts for a photo the person walked away from. A save that fails after the close is
 * dropped; one that fails on an open sheet is thrown for the caller to show.
 */
export async function saveCapturedPhoto(opts: {
  save: () => Promise<void>;
  discard: () => Promise<void>;
  abandoned: () => boolean;
}): Promise<boolean> {
  if (opts.abandoned()) return false;
  try {
    await opts.save();
  } catch (cause) {
    if (!opts.abandoned()) throw cause;
    await opts.discard().catch(() => undefined);
    return false;
  }
  if (opts.abandoned()) {
    await opts.discard();
    return false;
  }
  return true;
}
