import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';

/**
 * A stored Trial value that reads but does not parse (#4828). It is not "nothing stored": it may hold most of
 * what the person typed, and the next change would have replaced it. Every Trials reader goes through
 * `readStored`, which treats it like a failed read: it throws, so the screen shows the failed card and no
 * change is written, and a raw copy is kept under `<key>.damaged` first.
 *
 * The copies are a JSON array of `{ at, raw }`, newest first, at most `COPIES_MAX`, with a raw value that is
 * already in it left out, so two different damaged values in turn both survive and a repeat read writes nothing.
 */
export const damagedKey = (key: string) => `${key}.damaged`;

export const COPIES_MAX = 3;
export type DamagedCopy = { at: string; raw: string };

/** What the `.damaged` key holds. A bare text (an older build kept one raw value) counts as one copy. */
export function parseCopies(stored: string | null): DamagedCopy[] {
  if (!stored) return [];
  try {
    const parsed: unknown = JSON.parse(stored);
    if (Array.isArray(parsed)) {
      return parsed.filter((c): c is DamagedCopy => !!c && typeof c === 'object' && typeof (c as DamagedCopy).raw === 'string' && typeof (c as DamagedCopy).at === 'string');
    }
  } catch {
    // not JSON: a bare raw value
  }
  return [{ at: '', raw: stored }];
}

/**
 * Keeps `raw` under `<key>.damaged` unless it is already there. A copy that cannot be read or written is no
 * worse than none, because the value itself is never touched; if the copies cannot be read, none is replaced.
 */
export async function keepCopy(storage: ScopedStorage, key: string, raw: string): Promise<void> {
  try {
    const copies = parseCopies(await storage.get(damagedKey(key)));
    if (copies.some((c) => c.raw === raw)) return;
    const next = [{ at: new Date().toISOString(), raw }, ...copies].slice(0, COPIES_MAX);
    await storage.set(damagedKey(key), JSON.stringify(next));
  } catch {
    // see above
  }
}

export class DamagedValueError extends Error {
  constructor(readonly storageKey: string) {
    super(`The value stored under ${storageKey} could not be parsed`);
  }
}
export const isDamagedValue = (error: unknown): error is DamagedValueError => error instanceof DamagedValueError;

/** Whether the stored text parses as JSON. */
export function isJson(raw: string): boolean {
  try {
    JSON.parse(raw);
    return true;
  } catch {
    return false;
  }
}

/**
 * The key's value, read through `parse`. Empty or missing is "nothing stored". Text that `readable` refuses
 * (JSON that does not parse, unless a key's plain text is checked another way) is copied to `<key>.damaged`
 * and throws `DamagedValueError`.
 */
export async function readStored<T>(
  storage: ScopedStorage,
  key: string,
  parse: (raw: string | null) => T,
  readable: (raw: string) => boolean = isJson,
): Promise<T> {
  const raw = await storage.get(key);
  if (raw && !readable(raw)) {
    await keepCopy(storage, key, raw);
    throw new DamagedValueError(key);
  }
  return parse(raw);
}

/** Starts again after a damaged value: removes that key only. The `.damaged` copy stays. */
export const startAgain = (storage: ScopedStorage, key: string) => storage.remove(key);
