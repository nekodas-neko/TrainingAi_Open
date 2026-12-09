import type { LocalThread } from './models.ts';

/** What the history screen says on a phone-only entry the server does not have all of (#4405). */
export const UNSAVED_LINE = 'Has unsaved messages';

/** Whether this entry holds something the server's copy of its thread lacks. Entries written before
 *  the flag existed count only when they carry unsent text. */
export const hasUnsaved = (thread: LocalThread) =>
  thread.unsaved === true || !!thread.frame.input.trim();

/**
 * The local entries the history screen lists: those whose thread is not on the server, and those
 * whose thread is but that hold unsaved messages or unsent text. Hiding the others is safe because
 * the server has everything in them.
 */
export function listedLocalThreads(local: LocalThread[], remote: { id: string }[]) {
  return local.filter(
    (thread) =>
      hasUnsaved(thread) || !remote.some((server) => server.id === thread.frame.threadId),
  );
}
