import { undoError } from './models.ts';

/**
 * What the applied row's Undo did (#4593). Kept out of the component so the answers can be tested:
 * the same route as History → Changes, and the same reading of its refusals.
 */
export type UndoVerdict =
  | { kind: 'done' }
  | { kind: 'busy'; text: string }
  | { kind: 'moved'; text: string }
  | { kind: 'failed'; text: string };

export const MOVED_ON_TEXT =
  'This change can no longer be undone because your training or settings have moved on.';
export const WRITE_BUSY_TEXT = 'Another change is saving; try again.';

export async function undoFromRow(
  actions: { undo(id: string): Promise<boolean> },
  changeId: string,
): Promise<UndoVerdict> {
  try {
    // `false` is the actions' own "a write is in flight": nothing was sent.
    return (await actions.undo(changeId)) ? { kind: 'done' } : { kind: 'busy', text: WRITE_BUSY_TEXT };
  } catch (error) {
    // A busy 409 changed nothing and can be tried again; any other 409 means it has moved on (#4084).
    const moved =
      (error as { status?: number })?.status === 409 && (error as { busy?: boolean }).busy !== true;
    return moved
      ? { kind: 'moved', text: MOVED_ON_TEXT }
      : { kind: 'failed', text: undoError(error) };
  }
}

/** One Undo in flight at a time: a second tap while the first is out sends nothing. */
export function singleFlight() {
  let flying = false;
  return async <T>(run: () => Promise<T>): Promise<T | undefined> => {
    if (flying) return undefined;
    flying = true;
    try {
      return await run();
    } finally {
      flying = false;
    }
  };
}

/** Undone from History → Changes after the card was drawn: the change record says so. */
export const undoneInHistory = (
  history: { changes: { id: string; undoneAt: string | null }[] } | null | undefined,
  changeId: string | undefined,
) => !!changeId && !!history?.changes.some((c) => c.id === changeId && c.undoneAt);
