import type { z } from 'zod';
import type { ScopedStorage } from '../storage/LocalStorage.ts';
import { reportError } from '../reporting/index.ts';

// How a device outbox reads what it saved last time. A read that fails (the database is busy) is
// retried, then fails the load: the outbox stays unloaded and never writes over a queue it could
// not read (#4719). Data that is there but unreadable (damaged, or saved by a newer app) is copied
// to `<key>.corrupt` before the outbox starts empty, so nothing is lost and a person can recover it.
export const LOAD_RETRY_DELAYS_MS = [250, 1_000, 4_000];

export type SafeLoadOptions = {
  /** Waits between read attempts; tests pass an instant one. */
  wait?: (ms: number) => Promise<void>;
  now?: () => number;
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The saved queue, or null when nothing readable is saved. Throws when storage cannot be read. */
export async function loadSavedQueue<T>(
  storage: ScopedStorage,
  key: string,
  schema: z.ZodType<T>,
  options: SafeLoadOptions = {},
): Promise<T | null> {
  const wait = options.wait ?? sleep;
  let failure: unknown;
  for (let attempt = 0; attempt <= LOAD_RETRY_DELAYS_MS.length; attempt++) {
    if (attempt > 0) await wait(LOAD_RETRY_DELAYS_MS[attempt - 1]);
    try {
      const raw = await storage.get(key);
      if (raw === null || raw === undefined || raw === '') return null;
      let parsed: z.ZodSafeParseResult<T> | null = null;
      try {
        parsed = schema.safeParse(JSON.parse(raw));
      } catch {
        parsed = null;
      }
      if (parsed?.success) return parsed.data;
      const kept = await keepCorrupt(storage, key, raw, options.now ?? Date.now);
      // An empty main key reads as nothing saved, so the same damage is not found on every launch.
      // Clear only what was read: another loader may have written a good queue meanwhile, and a
      // blind write would erase it.
      if ((await storage.get(key)) === raw) await storage.set(key, '');
      if (kept)
        reportError(new Error(`Saved queue ${key} could not be read; kept under ${key}.corrupt`), {
          apiPath: key,
        });
      return null;
    } catch (error) {
      failure = error;
    }
  }
  reportError(failure, { apiPath: key });
  throw failure instanceof Error ? failure : new Error('Saved queue could not be read');
}

async function keepCorrupt(storage: ScopedStorage, key: string, raw: string, now: () => number) {
  const slot = `${key}.corrupt`;
  const names = (await storage.keys?.(`${slot}.`)) ?? [];
  // Already kept in any copy: do not stack copies, never overwrite a different one.
  for (const name of [slot, ...names.filter((n) => n.startsWith(`${slot}.`))]) {
    if ((await storage.get(name)) === raw) return false;
  }
  const held = await storage.get(slot);
  await storage.set(held === null || held === undefined ? slot : `${slot}.${now()}`, raw);
  return true;
}
