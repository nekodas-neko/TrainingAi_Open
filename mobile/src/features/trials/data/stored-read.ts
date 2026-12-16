import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';

/**
 * A read of something the person typed in a Trial, with its failure kept apart from "nothing saved" (#4824).
 * A storage that throws used to come back as the empty value, so the next change wrote over what was there.
 */
export type StoredRead<T> = { ok: true; value: T } | { ok: false };

export async function loadStored<T>(storage: ScopedStorage, read: (storage: ScopedStorage) => Promise<T>): Promise<StoredRead<T>> {
  try {
    return { ok: true, value: await read(storage) };
  } catch {
    return { ok: false };
  }
}

/**
 * Whether a change may be written: only once a read has succeeded (or this run already saw the value).
 * Before that the screen does not know what is stored, so a write could replace it.
 */
export const mayWriteStored = (current: unknown | null | undefined) => current !== null && current !== undefined;

/** Said when a change is refused because the saved value has not been read yet. */
export const NOT_READ_NOTE = 'Couldn’t read what you saved on this phone, so nothing was changed. Try reading it again first.';
/** The title and message of the card that stands in for a screen whose saved values could not be read. */
export const STORED_FAILED_TITLE = 'Couldn’t read what you saved';
export const STORED_FAILED_MESSAGE = 'Your saved values on this phone are untouched. Try reading them again.';
