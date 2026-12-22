import { z } from 'zod';
import { registerAccountCache } from '../../../core/account-caches.ts';
import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';
import { TRIAL_GROUPS, type TrialGroupId } from '../registry.ts';

/** How the hub was left (#4925): which groups are open. Kept on this phone per account, never sent. */
export const HUB_KEY = 'trials.hub.v1';
export type HubMemory = { open: TrialGroupId[] };

export const emptyHub = (): HubMemory => ({ open: [] });

const schema = z.object({ open: z.array(z.string()).catch([]) });

/** Nothing typed is kept here, so anything unreadable is simply a hub that has not been used. */
export function parseHub(raw: string | null): HubMemory {
  if (!raw) return emptyHub();
  try {
    const saved = schema.safeParse(JSON.parse(raw));
    if (!saved.success) return emptyHub();
    return { open: TRIAL_GROUPS.map((group) => group.id).filter((id) => saved.data.open.includes(id)) };
  } catch {
    return emptyHub();
  }
}

export const toggledGroup = (hub: HubMemory, group: TrialGroupId): HubMemory => ({
  ...hub,
  open: hub.open.includes(group) ? hub.open.filter((id) => id !== group) : [...hub.open, group],
});

// Kept for this run of the app, so a repeat visit paints as it was left without waiting for the read.
const held = new Map<string, HubMemory>();
export const heldHub = (accountKey: string | null) => (accountKey ? (held.get(accountKey) ?? null) : null);
export const holdHub = (accountKey: string | null, hub: HubMemory) => void (accountKey && held.set(accountKey, hub));
export const clearHeldHub = registerAccountCache(() => held.clear());

// One write after another, so the last change is the one left on the phone.
let queue: Promise<unknown> = Promise.resolve();

/** Saves what the hub remembers. A failed write costs only that memory, so it says nothing. */
export function saveHub(storage: ScopedStorage, hub: HubMemory): Promise<void> {
  const run = queue.then(() => storage.set(HUB_KEY, JSON.stringify(hub))).catch(() => undefined);
  queue = run;
  return run;
}
