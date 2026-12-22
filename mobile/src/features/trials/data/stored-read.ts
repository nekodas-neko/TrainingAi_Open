import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';
import { isDamagedValue } from './damaged.ts';

/**
 * A read of something the person typed in a Trial, with its failure kept apart from "nothing saved" (#4824).
 * A storage that throws used to come back as the empty value, so the next change wrote over what was there.
 */
export type StoredRead<T> = { ok: true; value: T } | { ok: false; damaged: boolean };

export async function loadStored<T>(storage: ScopedStorage, read: (storage: ScopedStorage) => Promise<T>): Promise<StoredRead<T>> {
  try {
    return { ok: true, value: await read(storage) };
  } catch (error) {
    // `damaged`: the storage answered, but what it holds does not parse (#4828). Retry reads the same value again.
    return { ok: false, damaged: isDamagedValue(error) };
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
/** Said instead when the saved value is there but damaged (#4828): it was left as it was, and a copy was kept. */
export const STORED_DAMAGED_MESSAGE =
  'What you saved on this phone is damaged, so nothing was changed and a copy was kept. Try reading it again, or start again.';
export const START_AGAIN_TITLE = 'Start again?';
export const START_AGAIN_MESSAGE = 'This clears the damaged saved value so you can start fresh. A copy of it stays on this phone.';
