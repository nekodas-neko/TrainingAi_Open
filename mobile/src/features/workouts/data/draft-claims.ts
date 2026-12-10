// #4457, #4463. Every opening of a draft's editor shares one draft key, and the phone's storage runs writes in order. So
// a closed sheet's late discard can land after a reopened sheet's fresh save and remove it. The
// store keeps no id on a draft, so each write takes a count here: a discard goes ahead only while
// no later write to that key has been issued.
// Counts are per account too: signing in as someone else on the same phone must not make one
// account's write stand in the way of the other's discard.
const writes = new Map<string, number>();

/** Notes a write to `key` (for `account`) and returns whether it is still the latest one. */
export function claimDraft(key: string, account = ''): () => boolean {
  const id = JSON.stringify([account, key]);
  const mine = (writes.get(id) ?? 0) + 1;
  writes.set(id, mine);
  return () => writes.get(id) === mine;
}

