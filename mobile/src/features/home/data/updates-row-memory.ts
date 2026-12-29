import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';
import type { BannerType } from './banner-data.ts';

// #5325: Home's updates row is built from saved views that are read after the first draw, so it used
// to arrive late and push the cards under it down. What the last visit showed is read at start-up,
// ahead of the first screen, and its height is held until this visit's own answer is in.

const KEY = 'home-updates-row.v1';
export type UpdatesRow = { height: number; types: BannerType[]; day: string; week: string };
let held: UpdatesRow | null = null;

/** Queued at start-up, ahead of the reads the first screen waits for. Never rejects. */
export async function loadUpdatesRow(storage: ScopedStorage) {
  try {
    const saved = JSON.parse((await storage.get(KEY)) ?? 'null') as UpdatesRow | null;
    held = saved && saved.height > 0 && Array.isArray(saved.types) ? saved : null;
  } catch {
    held = null;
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
export async function rememberUpdatesRow(storage: ScopedStorage, row: UpdatesRow | null) {
  if (JSON.stringify(row) === JSON.stringify(held)) return;
  held = row;
  if (row) await storage.set(KEY, JSON.stringify(row));
  else await storage.remove(KEY);
}
