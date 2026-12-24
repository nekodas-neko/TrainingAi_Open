import { undoError } from './models.ts';

/**
 * What an Undo did (#4593), for the applied row in the chat and for History → Changes alike (#5123). Kept
 * out of the components so the answers can be tested, and so the two cannot read one answer differently.
 * `moved` closes the row for good; `busy` and `failed` leave it open to try again.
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
    // The one place a refusal is read by its status. A 404 the server wrote (the change or what it changed is
    // gone; a proxy's or a deploy's 404 says neither) and a 409 that is not busy (moved on, #4084) cannot succeed. Everything else can be tried again: busy,
    // offline, timed out, a server error, too many requests, and a 400 whose reason may pass.
    const { status, busy, validation } = (error ?? {}) as { status?: number; busy?: boolean; validation?: boolean };
    const moved = (status === 404 && validation === true) || (status === 409 && busy !== true);
    return moved
      ? { kind: 'moved', text: MOVED_ON_TEXT }
      : { kind: 'failed', text: undoError(error) };
  }
}

/** The route's 400 for a change that is already undone: the end state the person asked for. */
export const alreadyUndone = (error: unknown) => {
  const said = (error ?? {}) as { status?: number; serverMessage?: unknown };
  return said.status === 400 && said.serverMessage === 'Already undone';
};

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
