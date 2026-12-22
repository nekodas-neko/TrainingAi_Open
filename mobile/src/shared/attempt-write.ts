import { failureNotice } from '../core/reporting/index.ts';

// Run a store write that nothing else reports on. Resolves null when it stored, or the notice to show
// when it was refused (also sent to error reporting). It never rejects, so a fire-and-forget caller
// leaves no unhandled rejection and the person is never left thinking a refused change was saved.
export async function attemptWrite(
  write: () => Promise<unknown> | unknown,
  notice: string,
): Promise<string | null> {
  try {
    await write();
    return null;
  } catch (failure) {
    return failureNotice(notice, failure);
  }
}

// attemptWrite, then hand the result to a notice slot: the notice when the write was refused, null
// when it stored (which clears an earlier notice). `alive` skips the slot once its screen is gone.
export async function reportWrite(
  write: () => Promise<unknown> | unknown,
  notice: string,
  show: (notice: string | null) => void,
  alive: () => boolean = () => true,
): Promise<void> {
  const failed = await attemptWrite(write, notice);
  if (alive()) show(failed);
}
