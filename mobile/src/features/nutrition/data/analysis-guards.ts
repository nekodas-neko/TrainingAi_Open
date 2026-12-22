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
  // Only while no reopened sheet has taken the photo key since: its photo is not ours to remove (#4518).
  if (opts.photoLatest()) await opts.clearPhoto();
  if (!opts.abandoned()) return true;
  if (opts.loggerLatest()) await opts.discardLogger();
  if (opts.photoLatest()) await opts.discardPhoto();
  return false;
}

/**
 * One analysis from the scan to the saved draft: the scan only if the sheet is still open, the
 * answer shown through `build`, then the drafts written and checked again. Returns null when the
 * sheet was closed before the scan, or while it ran or saved (nothing is left behind), otherwise
 * the built value. Every caller of the sheet's `analyse()` goes through here, so none can post to
 * the scan route on a closed sheet (#4463).
 */
export async function analyseFood<S, N>(opts: {
  scan: () => Promise<S>;
  build: (scans: S) => N;
  save: (built: N) => Parameters<typeof saveAnalysedDraft>[0];
  abandoned: () => boolean;
}): Promise<N | null> {
  const scans = await scanIfOpen({ scan: opts.scan, abandoned: opts.abandoned });
  if (!scans) return null;
  const built = opts.build(scans);
  return (await saveAnalysedDraft(opts.save(built))) ? built : null;
}
