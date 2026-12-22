import { accountWipeCount } from '../../../core/account-caches.ts';

/** How long a note waits after the last keystroke before it is written to the phone. */
export const NOTE_SAVE_DELAY_MS = 400;

/**
 * Holds a note's text and writes it once typing pauses (#4952): a save re-reads, checks and rewrites
 * every Trial's state, so one per keystroke was the cost. The newest text is always the one written,
 * and `flush` writes it now: the field calls it on blur, when it unmounts, when the app goes to the
 * background, and before another control on the card changes the Trial, so no character waits behind
 * the timer when the screen goes away.
 */
export function createNoteSaver(
  save: (text: string) => void,
  delayMs = NOTE_SAVE_DELAY_MS,
  wipeCount: () => number = accountWipeCount,
) {
  let pending: string | null = null;
  // The wipe count when the text was typed: a wipe since then means the account it was typed in is gone.
  let typedAt = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (pending === null) return;
    const text = pending;
    pending = null;
    if (wipeCount() !== typedAt) return;
    save(text);
  };
  return {
    /** Takes the text as typed; the write follows `delayMs` after the last call. */
    type(text: string) {
      pending = text;
      typedAt = wipeCount();
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(flush, delayMs);
    },
    flush,
    /** Whether text is typed and not yet written. */
    get waiting() {
      return pending !== null;
    },
  };
}
