// #4458. Analysing a food is a model call followed by a draft write, and Log Food can be closed
// before either. Plain functions so a test can drive the ordering without a screen.

/**
 * Runs the scan only for a sheet that is still open, and returns null when the sheet was closed
 * before it started or while it ran. A closed sheet never reaches the scan route at all, whichever
 * button asked: the photo, the retry or the text estimate.
 */
export async function scanIfOpen<T>(opts: {
  scan: () => Promise<T>;
  abandoned: () => boolean;
}): Promise<T | null> {
  if (opts.abandoned()) return null;
  const result = await opts.scan();
  return opts.abandoned() ? null : result;
}

/**
 * Writes the analysed food's draft and drops the photo draft, then checks the sheet again. If it
 * was closed during those writes, both drafts are discarded (only where no later write has taken
 * the key since, see `claimDraft`) and false is returned so the caller shows nothing.
 */
export async function saveAnalysedDraft(opts: {
  saveLogger: () => Promise<void>;
  clearPhoto: () => Promise<void>;
  discardLogger: () => Promise<void>;
  discardPhoto: () => Promise<void>;
  loggerLatest: () => boolean;
  photoLatest: () => boolean;
  abandoned: () => boolean;
}): Promise<boolean> {
  await opts.saveLogger();
  await opts.clearPhoto();
  if (!opts.abandoned()) return true;
  if (opts.loggerLatest()) await opts.discardLogger();
  if (opts.photoLatest()) await opts.discardPhoto();
  return false;
}
