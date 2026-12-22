import type { ScopedStorage } from '../storage/LocalStorage.ts';
import type { FailedItem } from './set-aside.ts';

// A saved record a person made that this version cannot read (#4725): the recording in progress,
// a whole workout journal. It is copied, raw and unchanged, to its own key before anything is
// written over the original, and the copy is read back and compared. If that fails the caller
// leaves its store closed, as before. Nothing is deleted to get a store open.
const MARK = ':unreadable:';

export type KeptRecord = { id: string; at: number };

export const keptKey = (key: string, at: number) => `${key}${MARK}${at}`;

// Copies `raw` aside under `<key>:unreadable:<at>`. The same record kept twice (an open that did
// not get to write before the next one) reuses the copy it already has. Throws if the copy cannot
// be written or does not read back identical.
export async function keepRaw(
  storage: ScopedStorage,
  key: string,
  raw: string,
  at: number,
): Promise<KeptRecord> {
  for (const existing of await listKept(storage, key)) {
    if ((await storage.get(keptKey(key, existing.at))) === raw) {
      return existing;
    }
  }
  let stamp = at;
  while ((await storage.get(keptKey(key, stamp))) !== null) {
    stamp++;
  }
  const copy = keptKey(key, stamp);
  await storage.set(copy, raw);
  if ((await storage.get(copy)) !== raw) {
    await storage.remove(copy).catch(() => undefined);
    throw new Error('The unreadable record could not be copied aside.');
  }
  return { id: copy, at: stamp };
}

// A companion of a kept record (a route, a pace tally) saved under the same stamp as the record's
// own copy, which is where restore and Discard look for it. A copy already there stays: it was
// made from the same recording by an earlier open. Throws if the copy does not read back identical.
export async function keepCompanion(
  storage: ScopedStorage,
  key: string,
  at: number,
  raw: string,
): Promise<void> {
  const copy = keptKey(key, at);
  if ((await storage.get(copy)) !== null) {
    return;
  }
  await storage.set(copy, raw);
  if ((await storage.get(copy)) !== raw) {
    await storage.remove(copy).catch(() => undefined);
    throw new Error('The unreadable record could not be copied aside.');
  }
}

// The copies of `key` on this phone, oldest first. A storage that cannot list keys finds none.
export async function listKept(storage: ScopedStorage, key: string): Promise<KeptRecord[]> {
  const found = (await storage.keys?.(`${key}${MARK}`)) ?? [];
  return found
    .map((id) => ({ id, at: Number(id.slice(key.length + MARK.length)) }))
    .filter((entry) => Number.isFinite(entry.at))
    .sort((a, b) => a.at - b.at);
}

// Tries each copy against the store's reader. `restore` returns true once it has written the record
// back and that write is confirmed; only then is the copy removed. A copy that still cannot be read
// stays, and so does one the reader declines. Returns the copies still kept.
export async function restoreKept(
  storage: ScopedStorage,
  key: string,
  restore: (raw: string, record: KeptRecord) => Promise<boolean>,
  siblings: string[] = [],
): Promise<KeptRecord[]> {
  const left: KeptRecord[] = [];
  for (const record of await listKept(storage, key)) {
    const raw = await storage.get(record.id);
    let restored = false;
    try {
      restored = raw !== null && (await restore(raw, record));
    } catch {
      restored = false;
    }
    if (restored) {
      try {
        await removeKept(storage, key, record, siblings);
      } catch {
        // A copy that would not go stays listed, with the record's own copy: Discard clears it.
        left.push(record);
      }
    } else {
      left.push(record);
    }
  }
  return left;
}

// Removes a copy, and the copies of its companion keys saved with it. The companions go first and
// the record's own copy last, because that is the one Sync health lists: if a removal fails
// part-way the record is still listed, and Discard can finish, rather than a companion being left
// behind with nothing pointing at it (#4745).
export async function removeKept(
  storage: ScopedStorage,
  key: string,
  record: KeptRecord,
  siblings: string[] = [],
) {
  for (const sibling of siblings) {
    await storage.remove(keptKey(sibling, record.at));
  }
  await storage.remove(record.id);
}

// How Sync health lists a kept record: Discard only. A newer version that can read it brings it
// back on its own.
export function keptItems(
  queue: string,
  kept: KeptRecord[],
  label: string,
  detail: string,
): FailedItem[] {
  return kept.map((record) => ({
    list: queue,
    id: record.id,
    label,
    date: '',
    error: detail,
    attempts: 0,
    unreadable: true,
  }));
}
