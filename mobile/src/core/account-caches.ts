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

let wipes = 0;

/**
 * Counts the times this phone's data was wiped: an admin reset, an account change or account
 * deletion (#4964). One wipe may count more than once; only whether the number moved matters.
 * Typing still waiting on a timer notes the count and is dropped if it has moved, so it is not
 * written back into the wiped account. Only a real wipe bumps it: sign-out keeps the data, and
 * the flush on the way out is what saves the typing there.
 */
export function accountWipeCount(): number {
  return wipes;
}

/** Called around each wipe: by the device settle and by account deletion. */
export function noteAccountWipe() {
  wipes += 1;
}

/** Clears every registered cache. One that throws does not stop the rest. */
export function clearAccountCaches() {
  for (const clear of clears) {
    try {
      clear();
    } catch {}
  }
}
