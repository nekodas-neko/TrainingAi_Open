import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';
import type { BannerType } from './banner-data.ts';

// #5325: Home's updates row is built from saved views that are read after the first draw, so it used
// to arrive late and push the cards under it down. What the last visit showed is read before Home
// draws, and its height is held until this visit's own answer is in. It is the account's own: it is
// kept in the account's storage and forgotten when the account changes.

const KEY = 'home-updates-row.v1';
export type UpdatesRow = { height: number; types: BannerType[]; day: string; week: string };
let owner: ScopedStorage | null = null;
let held: UpdatesRow | null = null;
// Moves with every change to what is held, so a slow read cannot put an older value back.
let revision = 0;

/** Signed out: nothing is held. */
export function forgetUpdatesRow() {
  owner = null;
  held = null;
  revision++;
}

/** Reads this account's last row. Another account's is dropped at once. Never rejects. */
export async function loadUpdatesRow(storage: ScopedStorage) {
  if (storage === owner) return;
  forgetUpdatesRow();
  owner = storage;
  const asked = revision;
  try {
    const saved = JSON.parse((await storage.get(KEY)) ?? 'null') as UpdatesRow | null;
    if (asked === revision && saved && saved.height > 0 && Array.isArray(saved.types)) held = saved;
  } catch {
    // Unreadable: nothing is held, and the next row writes over it.
  }
}

/** The height to hold for the row, or 0 when nothing shown last time can still be there. */
export function heldRowHeight(day: string, week: string) {
  if (!held) return 0;
  const row = held;
  const stands = row.types.some((type) =>
    type === 'goals' ? true : type === 'week' ? row.week === week : row.day === day,
  );
  return stands ? row.height : 0;
}

/** What the row shows now; null when there is no row. */
export async function rememberUpdatesRow(row: UpdatesRow | null) {
  if (!owner || JSON.stringify(row) === JSON.stringify(held)) return;
  held = row;
  revision++;
  if (row) await owner.set(KEY, JSON.stringify(row));
  else await owner.remove(KEY);
}
