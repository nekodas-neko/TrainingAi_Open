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
