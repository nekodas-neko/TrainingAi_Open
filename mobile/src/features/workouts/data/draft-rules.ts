// How a draft relates to the saved data its form was seeded from (#5088).

export type DraftRules<T> = {
  /** A value that holds nothing the person did, whatever it differs from. */
  untouched?: (value: T) => boolean;
  /** Edits made over `seed`, shown now that the saved data is `saved`. Unset: the edits as they are. */
  rebase?: (seed: T, mine: T, saved: T) => T;
  /** A draft stored before seeds were: whether it may hold something of the person's. Unset: it does. */
  keepUnseeded?: (old: T, saved: T) => boolean;
  /** A draft stored before seeds were that was typed over a blank form: that blank, so what was left
   *  alone takes the saved value. Unset or undefined: `keepUnseeded` decides. */
  unseededSeed?: (old: T) => T | undefined;
};

/** The same data, whatever the key order; an absent key and an undefined one are one thing. */
export function draftText(value: unknown, skip?: ReadonlySet<string>): string {
  return JSON.stringify(value, (key, item: unknown) => {
    if (skip?.has(key)) return undefined;
    return isRecord(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1)))
      : item;
  });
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
// A row's place, which the app rewrites on every row when one moves or goes: program sessions and
// exercises on a reorder, style sets on a save. A change to it alone is not a change to the row.
const PLACE = new Set(['position', 'setNumber']);
const rowText = (row: unknown) => draftText(row, PLACE);
/** `row` as it was before the app unlinked it from a superset whose other rows are gone from `rows`. */
function relinked(row: unknown, before: unknown, seed: unknown[], rows: unknown[]) {
  if (!isRecord(row) || !isRecord(before) || row.supersetGroup != null) return row;
  const group = before.supersetGroup;
  if (group == null) return row;
  const alone = !seed.some(
    (other) =>
      isRecord(other) &&
      other.supersetGroup === group &&
      idOf(other) !== idOf(before) &&
      rows.some((kept) => idOf(kept) === idOf(other)),
  );
  return alone ? { ...row, supersetGroup: group } : row;
}
// A row with no id (a new style set) that equals a row new to the saved data is that row: its save
// landed, though it was reported as failed. Each saved row answers for one, so two alike both stay.
const WHICH = new Set([...PLACE, 'id']);
function landed(mine: unknown[], saved: unknown[], was: Map<unknown, unknown>): unknown[] {
  const known = new Set(mine.map(idOf));
  const added = saved.filter((row) => !was.has(idOf(row)) && !known.has(idOf(row)));
  return mine.map((row) => {
    if (idOf(row) !== null) return row;
    const at = added.findIndex((other) => draftText(other, WHICH) === draftText(row, WHICH));
    return at < 0 ? row : added.splice(at, 1)[0];
  });
}
function mergeRows(seed: unknown[], mine: unknown[], saved: unknown[]): unknown[] {
  const byId = (rows: unknown[]) => new Map(rows.map((row) => [idOf(row), row]));
  const was = byId(seed);
  const now = byId(saved);
  mine = landed(mine, saved, was);
  const own = byId(mine);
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
    const before = was.get(id);
    const kept = (row: unknown, rows: unknown[]) =>
      rowText(relinked(row, before, seed, rows)) === rowText(before) ? [] : [row];
    if (theirs === undefined) return kept(current, saved);
    if (current === undefined) return kept(theirs, mine);
    return [merge(was.get(id), theirs, current)];
  });
}

/**
 * Whether both sides changed the same thing since `seed`, differently: what `mergeDraft` would
 * settle by dropping one of them (#5099). A row removed on one side and changed on the other counts.
 */
export function draftConflicts(seed: unknown, mine: unknown, saved: unknown): boolean {
  if (same(mine, seed) || same(saved, seed) || same(mine, saved)) return false;
  if (isRecord(seed) && isRecord(mine) && isRecord(saved)) {
    return Object.keys({ ...mine, ...saved }).some((key) =>
      draftConflicts(seed[key], mine[key], saved[key]),
    );
  }
  if (
    Array.isArray(seed) &&
    Array.isArray(mine) &&
    Array.isArray(saved) &&
    [...seed, ...saved].every((item) => idOf(item) !== null)
  ) {
    return rowsConflict(seed, mine, saved);
  }
  return true;
}
function rowsConflict(seed: unknown[], mine: unknown[], saved: unknown[]): boolean {
  const byId = (rows: unknown[]) => new Map(rows.map((row) => [idOf(row), row]));
  const was = byId(seed);
  const theirs = byId(mine);
  const now = byId(saved);
  // Both moved rows, to different orders.
  const order = (rows: unknown[]) =>
    rows.map(idOf).filter((id) => was.has(id) && theirs.has(id) && now.has(id));
  const [before, a, b] = [order(seed), order(mine), order(saved)];
  if (!same(a, before) && !same(b, before) && !same(a, b)) return true;
  return [...was].some(([id, row]) => {
    const x = theirs.get(id);
    const y = now.get(id);
    if (x === undefined && y === undefined) return false;
    if (x === undefined) return rowText(y) !== rowText(relinked(row, row, seed, saved));
    if (y === undefined) return rowText(x) !== rowText(relinked(row, row, seed, mine));
    return draftConflicts(row, x, y);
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
