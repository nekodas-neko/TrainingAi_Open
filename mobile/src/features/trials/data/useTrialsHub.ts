import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocalStorage } from '../../../core/storage/StorageProvider';
import { useAccountContext } from '../../account/AccountProvider';
import type { TrialGroupId } from '../registry';
import { HUB_KEY, emptyHub, heldHub, holdHub, parseHub, saveHub, toggledGroup, type HubMemory } from './hub-memory';
import { trialsAccountKey } from './trial-state';

/** This account's hub memory; null only on the first visit of a run, until the phone answers. */
export function useTrialsHub() {
  const storage = useLocalStorage();
  const connection = useAccountContext().dataReader;
  const accountKey = connection ? trialsAccountKey(connection.origin, connection.userId) : null;
  const scoped = useMemo(
    () => (connection ? storage.account(connection.origin, connection.userId) : null),
    [storage, connection],
  );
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
      void scoped.get(HUB_KEY).then(
        (raw) => {
          if (live && !heldHub(accountKey)) keep(parseHub(raw));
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
  }, [scoped, accountKey, keep]);
  const toggleGroup = useCallback(
    (group: TrialGroupId) => {
      if (!scoped || !hub) return;
      const next = toggledGroup(hub, group);
      keep(next);
      void saveHub(scoped, next);
    },
    [scoped, hub, keep],
  );
  return { hub, toggleGroup };
}
