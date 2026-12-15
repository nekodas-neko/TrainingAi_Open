// In-memory caches that hold one account's reads for the run (#4803). Each is keyed by account, so
// another account never reads them, but they should not outlive the account's scope either: sign-out,
// account deletion and a switch clear them. A module registers its clear when it loads; one that was
// never loaded holds nothing.
const clears = new Set<() => void>();

/** Registers a cache's clear. Returns the clear, so a module can export it as it registers it. */
export function registerAccountCache(clear: () => void): () => void {
  clears.add(clear);
  return clear;
}

/** Clears every registered cache. One that throws does not stop the rest. */
export function clearAccountCaches() {
  for (const clear of clears) {
    try {
      clear();
    } catch {}
  }
}
