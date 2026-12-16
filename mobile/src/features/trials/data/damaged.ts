import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';

/**
 * A stored Trial value that reads but does not parse (#4828). It is not "nothing stored": it may hold most of
 * what the person typed, and the next change would have replaced it. Every Trials reader goes through
 * `readStored`, which treats it like a failed read: it throws, so the screen shows the failed card and no
 * change is written, and a raw copy is kept under `<key>.damaged` first.
 */
export const damagedKey = (key: string) => `${key}.damaged`;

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
 * and throws `DamagedValueError`. Only the latest damaged copy of a key is kept; a failed copy is not worse
 * than none, because the value itself is never touched.
 */
export async function readStored<T>(
  storage: ScopedStorage,
  key: string,
  parse: (raw: string | null) => T,
  readable: (raw: string) => boolean = isJson,
): Promise<T> {
  const raw = await storage.get(key);
  if (raw && !readable(raw)) {
    await storage.set(damagedKey(key), raw).catch(() => undefined);
    throw new DamagedValueError(key);
  }
  return parse(raw);
}

/** Starts again after a damaged value: removes that key only. The `.damaged` copy stays. */
export const startAgain = (storage: ScopedStorage, key: string) => storage.remove(key);
