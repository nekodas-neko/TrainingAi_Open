import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocalStorage } from '../../../core/storage/StorageProvider';
import { useAccountContext } from '../../account/AccountProvider';
import type { TrialGroupId, TrialId } from '../registry';
import {
  emptyHub,
  heldHub,
  holdHub,
  markedSeen,
  preloadHub,
  saveHub,
  toggledGroup,
  type HubMemory,
} from './hub-memory';
import { trialsAccountKey } from './trial-state';

/** The signed-in account's store on this phone, and its key. */
function useHubScope() {
  const storage = useLocalStorage();
  const connection = useAccountContext().dataReader;
  const accountKey = connection ? trialsAccountKey(connection.origin, connection.userId) : null;
  const scoped = useMemo(
    () => (connection ? storage.account(connection.origin, connection.userId) : null),
    [storage, connection],
  );
  return { scoped, accountKey };
}

/** For the screen that leads to the hub: has the memory ready before the hub is opened. */
export function usePreloadTrialsHub() {
  const { scoped, accountKey } = useHubScope();
  useEffect(() => {
    // A failed read is left to the hub, which reads again.
    if (scoped) void preloadHub(scoped, accountKey).catch(() => undefined);
  }, [scoped, accountKey]);
}

/** This account's hub memory; null only on the first visit of a run, until the phone answers. */
export function useTrialsHub() {
  const { scoped, accountKey } = useHubScope();
  // Kept with its account, so another account never shows this one's.
  const [read, setRead] = useState<{ key: string | null; hub: HubMemory } | null>(null);
  const hub = read && read.key === accountKey ? read.hub : heldHub(accountKey);
  const keep = useCallback(
    (next: HubMemory) => {
      holdHub(accountKey, next);
      setRead({ key: accountKey, hub: next });
    },
    [accountKey],
  );
  useEffect(() => {
    let live = true;
    if (scoped && !heldHub(accountKey)) {
      void preloadHub(scoped, accountKey).then(
        (next) => {
          if (live) setRead({ key: accountKey, hub: next });
        },
        // Unread: the hub opens closed, and nothing is written over what is there until the person changes it.
        () => {
          if (live) setRead({ key: accountKey, hub: emptyHub() });
        },
      );
    }
    return () => {
      live = false;
    };
  }, [scoped, accountKey]);
  const toggleGroup = useCallback(
    (group: TrialGroupId) => {
      if (!scoped || !hub) return;
      const next = toggledGroup(hub, group);
      keep(next);
      void saveHub(scoped, next);
    },
    [scoped, hub, keep],
  );
  const markSeen = useCallback(
    (id: TrialId) => {
      const base = heldHub(accountKey);
      if (!scoped || !base) return;
      const next = markedSeen(base, id);
      if (next === base) return;
      keep(next);
      void saveHub(scoped, next);
    },
    [scoped, accountKey, keep],
  );
  return { hub, toggleGroup, markSeen };
}
