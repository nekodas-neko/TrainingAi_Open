import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';
import { heldStoredKey, replaceHeld } from './held-stored.ts';
import { SENT_RECORD_KEY, pruneRecord, readRecord, saveRecord, type RecordState } from './sent-record.ts';
import { TRAINER_NOTES_KEY, pruneNotes, readNotes, saveNotes, type NotesState } from './trainer-notes.ts';

/**
 * The trainer's own notes and kept sends are stored by relationship id (#4876). This is the one place they are
 * pruned: when this phone ends a relationship through `TrainerActions`, whether or not either Trial's page is open,
 * and when the server says one has ended (`trainer-held.ts`, #4943).
 * A relationships list never prunes (#4891): a saved or partial list is not proof a relationship ended, and pruning on
 * it could delete notes of people still accepted. Every read-change-write of the
 * two keys goes through `queueStoreWork`, so a prune and a recorded send never overwrite each other. A value that
 * cannot be read or is damaged is left exactly as it is.
 */
let queue: Promise<void> = Promise.resolve();
export function queueStoreWork(work: () => Promise<void>): Promise<void> {
  queue = queue.then(work, work);
  return queue;
}

const listeners = new Set<(relationshipId: string) => void>();
/** `TrainerActions` calls this once a relationship has been ended on the server. */
export const announceEnded = (relationshipId: string) => listeners.forEach((listener) => listener(relationshipId));
export function onRelationshipEnded(listener: (relationshipId: string) => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

type Keep = (relationshipId: string) => boolean;
const accounted = (accountKey: string | null, key: string, value: unknown) => {
  if (accountKey) replaceHeld(heldStoredKey(accountKey, key), value);
};

/** Takes out of both keys every relationship `keep` says no to; writes a key only when something went. */
export function pruneTrainerStores(scoped: ScopedStorage, accountKey: string | null, keep: Keep): Promise<void> {
  return queueStoreWork(async () => void (await takeFromTrainerStores(scoped, accountKey, keep)));
}

/** The same, for a caller already inside `queueStoreWork`. False when a key could not be read or saved. */
export async function takeFromTrainerStores(scoped: ScopedStorage, accountKey: string | null, keep: Keep): Promise<boolean> {
  const accepted = (state: Record<string, unknown>) => new Set(Object.keys(state).filter(keep));
  let done = true;
  try {
    const notes: NotesState = await readNotes(scoped);
    const next = pruneNotes(notes, accepted(notes));
    if (next !== notes) {
      await saveNotes(scoped, next);
      accounted(accountKey, TRAINER_NOTES_KEY, next);
    }
  } catch {
    // Not read or not saved: the key is as it was.
    done = false;
  }
  try {
    const record: RecordState = await readRecord(scoped);
    const next = pruneRecord(record, accepted(record));
    if (next !== record) {
      await saveRecord(scoped, next);
      accounted(accountKey, SENT_RECORD_KEY, next);
    }
  } catch {
    // Same.
    done = false;
  }
  return done;
}
