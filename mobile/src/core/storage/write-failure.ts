// A write to this phone's own storage that failed (a full disk, a locked or damaged database). The
// storage layer notes the thrown value here, without changing it, so a caller far up the stack can
// tell "could not save on this phone" from a request that never reached the server.
const failed = new WeakSet<object>();

export function noteWriteFailure(error: unknown) {
  if (error !== null && typeof error === 'object') failed.add(error);
  return error;
}

export function isLocalWriteFailure(error: unknown): boolean {
  return error !== null && typeof error === 'object' && failed.has(error);
}
