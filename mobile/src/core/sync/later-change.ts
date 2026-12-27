/**
 * #5260/#5265. An accepted change the read-back does not show was overtaken when the row shows
 * neither it nor what it held before: someone changed it afterwards. `before` is the fields the
 * change writes as they were, null when there was no row, absent when the phone did not know (or an
 * older build saved the change), which never counts. No row where there was one is a later delete;
 * a new row that cannot be found stays unconfirmed. Callers check the change itself first, and call
 * only after a read that succeeded.
 */
export type Before = Record<string, unknown> | null;

export function fieldsBefore(row: object, keys: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(
    keys.map((key) => [key, (row as Record<string, unknown>)[key] ?? null]),
  );
}

export function overtaken(
  before: Before | undefined,
  row: object | null | undefined,
  same: (key: string, now: unknown, was: unknown) => boolean = (_key, now, was) =>
    JSON.stringify(now) === JSON.stringify(was),
) {
  if (before === undefined) {
    return false;
  }
  if (!row) {
    return before !== null;
  }
  if (before === null) {
    return true;
  }
  const now = fieldsBefore(row, Object.keys(before));
  return Object.entries(before).some(([key, was]) => !same(key, now[key], was));
}
