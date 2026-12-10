// #4457, #4463. Every opening of a draft's editor shares one draft key, and the phone's storage runs writes in order. So
// a closed sheet's late discard can land after a reopened sheet's fresh save and remove it. The
// store keeps no id on a draft, so each write takes a count here: a discard goes ahead only while
// no later write to that key has been issued.
const writes = new Map<string, number>();

/** Notes a write to `key` and returns whether it is still the latest one. */
export function claimDraft(key: string): () => boolean {
  const mine = (writes.get(key) ?? 0) + 1;
  writes.set(key, mine);
  return () => writes.get(key) === mine;
}

