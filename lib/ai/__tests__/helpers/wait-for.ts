// Wait on what happened, not on the clock: poll a condition until it holds, with a deadline.
// A fixed `setTimeout` settle passes on a quiet machine and fails on a loaded one; this returns as soon
// as the thing has happened and only fails if it never does.
export async function waitFor(what: string, done: () => boolean, deadlineMs = 8000): Promise<void> {
  const started = Date.now()
  while (!done()) {
    if (Date.now() - started > deadlineMs) throw new Error(`timed out after ${deadlineMs} ms waiting for: ${what}`)
    await new Promise(r => setTimeout(r, 5))
  }
}
