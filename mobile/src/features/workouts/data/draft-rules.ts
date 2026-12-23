// How a draft relates to the saved data its form was seeded from (#5088).

export type DraftRules<T> = {
  /** A value that holds nothing the person did, whatever it differs from. */
  untouched?: (value: T) => boolean;
  /** Edits made over `seed`, shown now that the saved data is `saved`. Unset: the edits as they are. */
  rebase?: (seed: T, mine: T, saved: T) => T;
  /** A draft stored before seeds were: whether it may hold something of the person's. Unset: it does. */
  keepUnseeded?: (old: T, saved: T) => boolean;
};

/** The same data, whatever the key order; an absent key and an undefined one are one thing. */
export function draftText(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    isRecord(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1)))
      : item,
  );
}
const same = (a: unknown, b: unknown) => draftText(a) === draftText(b);
function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
const idOf = (item: unknown) =>
  isRecord(item) && (typeof item.id === 'string' || typeof item.id === 'number') ? item.id : null;

/**
 * What the person changed since `seed` is kept; everything else takes the saved value. Objects are
 * merged field by field, and lists whose saved rows all carry an id row by row. Where both changed
 * the same thing, the person's stands: it is what the form shows them before they save.
 */
export function mergeDraft<T>(seed: T, mine: T, saved: T): T {
  return merge(seed, mine, saved) as T;
}
function merge(seed: unknown, mine: unknown, saved: unknown): unknown {
  if (same(mine, seed)) return saved;
  if (same(saved, seed)) return mine;
  if (isRecord(seed) && isRecord(mine) && isRecord(saved)) {
    const keys = new Set([...Object.keys(saved), ...Object.keys(mine)]);
    return Object.fromEntries(
      [...keys]
        .map((key) => [key, merge(seed[key], mine[key], saved[key])])
        .filter(([, value]) => value !== undefined),
    );
  }
  if (
    Array.isArray(seed) &&
    Array.isArray(mine) &&
    Array.isArray(saved) &&
    [...seed, ...saved].every((item) => idOf(item) !== null)
  ) {
    return mergeRows(seed, mine, saved);
  }
  return mine;
}
function mergeRows(seed: unknown[], mine: unknown[], saved: unknown[]): unknown[] {
  const byId = (rows: unknown[]) => new Map(rows.map((row) => [idOf(row), row]));
  const was = byId(seed);
  const own = byId(mine);
  const now = byId(saved);
  // Their order if they moved a row, the saved one otherwise.
  const shared = (rows: unknown[], other: Map<unknown, unknown>) =>
    rows.map(idOf).filter((id) => other.has(id) && was.has(id));
  const moved = !same(shared(mine, was), shared(seed, own));
  const [first, second] = moved ? [mine, saved] : [saved, mine];
  const rows = first.slice();
  second.forEach((row, at) => {
    const id = idOf(row);
    const known = id !== null && first.some((other) => idOf(other) === id);
    if (!known) rows.splice(Math.min(at, rows.length), 0, row);
  });
  return rows.flatMap((row) => {
    const id = idOf(row);
    if (id === null || !was.has(id)) {
      return [own.has(id) && now.has(id) ? merge(undefined, own.get(id), now.get(id)) : row];
    }
    const theirs = own.get(id);
    const current = now.get(id);
    // Removed on one side: it goes, unless the other side changed it since.
    if (theirs === undefined) return same(current, was.get(id)) ? [] : [current];
    if (current === undefined) return same(theirs, was.get(id)) ? [] : [theirs];
    return [merge(was.get(id), theirs, current)];
  });
}

/**
 * The rules for a form seeded from saved data. An old draft with no seed cannot be told from the
 * data it was opened on, so it is kept only where it has typed text (`typed`) the saved data lacks.
 */
export function savedForm<T>(typed?: (draft: T) => (string | null | undefined)[]): DraftRules<T> {
  return {
    rebase: mergeDraft,
    keepUnseeded: (old, saved) => {
      if (!typed) return false;
      const known = typed(saved);
      return typed(old).some((text) => !!text?.trim() && !known.includes(text));
    },
  };
}
