import { z } from 'zod';
import { registerAccountCache } from '../../../core/account-caches.ts';
import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';
import { TRIAL_GROUPS, TRIAL_IDS, TRIAL_JOINS, type TrialGroupId, type TrialId, type TrialJoin } from '../registry.ts';

/**
 * How the hub was left (#4925): which groups are open, and which Trials count as seen. Kept on this phone per
 * account, never sent.
 */
export const HUB_KEY = 'trials.hub.v1';
export type HubMemory = {
  open: TrialGroupId[];
  /** Trials that no longer count as new; null until the hub has first loaded on this phone. */
  seen: string[] | null;
};

export const emptyHub = (): HubMemory => ({ open: [], seen: null });

const schema = z.object({
  open: z.array(z.string()).catch([]),
  seen: z.array(z.string()).nullable().catch(null),
});

/** Nothing typed is kept here, so anything unreadable is simply a hub that has not been used. */
export function parseHub(raw: string | null, joins: readonly TrialJoin[] = TRIAL_JOINS): HubMemory {
  if (!raw) return emptyHub();
  try {
    const saved = schema.safeParse(JSON.parse(raw));
    if (!saved.success) return emptyHub();
    // A record that names no Trial there is was never written by this app: it is damaged, so it starts over
    // rather than tagging every Trial as new.
    const known = [...TRIAL_IDS, ...joins.flatMap((join) => join.from.map((old) => old.id))] as string[];
    const seen = saved.data.seen?.some((id) => known.includes(id)) ? carriedSeen(saved.data.seen, joins) : null;
    return { open: TRIAL_GROUPS.map((group) => group.id).filter((id) => saved.data.open.includes(id)), seen };
  } catch {
    return emptyHub();
  }
}

/** A joined Trial is not new to someone who had seen any of the Trials it replaced. */
function carriedSeen(seen: string[], joins: readonly TrialJoin[]): string[] {
  const added = joins.filter((join) => !seen.includes(join.into) && join.from.some((old) => seen.includes(old.id)));
  return added.length ? [...seen, ...added.map((join) => join.into)] : seen;
}

export const toggledGroup = (hub: HubMemory, group: TrialGroupId): HubMemory => ({
  ...hub,
  open: hub.open.includes(group) ? hub.open.filter((id) => id !== group) : [...hub.open, group],
});

/**
 * The first load records every Trial there is as seen, so the tag only marks Trials added after that, never the
 * whole list at once. The record is of ids, not dates: a Trial added the same day still counts as new.
 */
export const withBaseline = (hub: HubMemory, ids: readonly string[] = TRIAL_IDS): HubMemory =>
  hub.seen ? hub : { ...hub, seen: [...ids] };

export const markedSeen = (hub: HubMemory, id: TrialId): HubMemory =>
  !hub.seen || hub.seen.includes(id) ? hub : { ...hub, seen: [...hub.seen, id] };

/**
 * New until first opened: its card from the hub (kept in `seen`), or its own screen (which records the day in
 * the Trial's `lastOpened`). With no record yet, nothing is new.
 */
export const isNewTrial = (hub: HubMemory, id: TrialId, lastOpened: string | null) =>
  hub.seen !== null && !hub.seen.includes(id) && lastOpened === null;

// Kept for this run of the app, so a repeat visit paints as it was left without waiting for the read.
const held = new Map<string, HubMemory>();
export const heldHub = (accountKey: string | null) => (accountKey ? (held.get(accountKey) ?? null) : null);
export const holdHub = (accountKey: string | null, hub: HubMemory) => void (accountKey && held.set(accountKey, hub));
export const clearHeldHub = registerAccountCache(() => held.clear());

// One write after another, so the last change is the one left on the phone.
let queue: Promise<unknown> = Promise.resolve();

/**
 * Saves what the hub remembers. A failed write costs only that memory, so it says nothing.
 *
 * A hub with no `seen` was never read, so the stored record of what has been seen is kept. If that cannot be
 * read either, nothing is written: a new baseline later would take the NEW tag off Trials never opened.
 */
export function saveHub(storage: ScopedStorage, hub: HubMemory): Promise<void> {
  const run = queue
    .then(async () => {
      const seen = hub.seen ?? parseHub(await storage.get(HUB_KEY)).seen;
      await storage.set(HUB_KEY, JSON.stringify({ ...hub, seen }));
    })
    .catch(() => undefined);
  queue = run;
  return run;
}

/**
 * Reads this account's hub memory into the run's copy, taking the baseline on the first load. More calls it
 * beside the switches, so the hub's first visit of a run paints at once. A failed read throws and holds nothing.
 */
export async function preloadHub(storage: ScopedStorage, accountKey: string | null): Promise<HubMemory> {
  const kept = heldHub(accountKey);
  if (kept) return kept;
  const saved = parseHub(await storage.get(HUB_KEY));
  // Another caller may have finished while this one was reading; what it holds is newer.
  const meanwhile = heldHub(accountKey);
  if (meanwhile) return meanwhile;
  const next = withBaseline(saved);
  holdHub(accountKey, next);
  if (next !== saved) void saveHub(storage, next);
  return next;
}
