/**
 * True for a server answer that names the reads it could not make (`degraded`, #4547). Its figures can
 * read lower than the truth, so a saved view never lets it replace a good copy of the same view held for
 * under half an hour (`HELD_COPY_MS`), reads again soon, and does not trust a saved copy that carries it.
 * One rule for every view that takes the hook, so they cannot drift apart.
 */
export const isMarked = (data: unknown) =>
  ((data as { degraded?: unknown } | null)?.degraded as string[] | undefined)?.length ? true : false;

/**
 * True when the answer names this particular lost read (e.g. `starting estimates`). Only a real list
 * counts: any other shape of `degraded` (a number, an object, a string) is not a mark, and this never
 * throws, because Start asks it before it has built anything.
 */
export const isMarkedFor = (data: unknown, name: string) => {
  try {
    const degraded = (data as { degraded?: unknown } | null)?.degraded;
    return Array.isArray(degraded) && degraded.includes(name);
  } catch {
    return false;
  }
};
