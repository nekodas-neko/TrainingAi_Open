// #4457, #4463. Every opening of a draft's editor shares one draft key, and the phone's storage runs writes in order. So
// a closed sheet's late discard can land after a reopened sheet's fresh save and remove it. The
// store keeps no id on a draft, so each write takes a count here: a discard goes ahead only while
// no later write to that key has been issued.
// Counts are per account too: signing in as someone else on the same phone must not make one
// account's write stand in the way of the other's discard.
const writes = new Map<string, number>();

/**
 * The one name for an account in these counts. Every caller builds it here: a save counted under one
 * spelling and a discard checked under another would never meet, and the discard would go ahead.
 */
export function draftAccount(
  connection: { origin: string; userId: string } | null | undefined,
): string {
  return connection ? JSON.stringify([connection.origin, connection.userId]) : '';
}

/** Notes a write to `key` (for `account`, from `draftAccount`) and returns whether it is still the latest one. */
export function claimDraft(key: string, account: string): () => boolean {
  const id = JSON.stringify([account, key]);
  const mine = (writes.get(id) ?? 0) + 1;
  writes.set(id, mine);
  return () => writes.get(id) === mine;
}

