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
