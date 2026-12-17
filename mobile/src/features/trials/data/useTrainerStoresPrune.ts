import { useEffect, useMemo } from 'react';
import { useLocalStorage } from '../../../core/storage/StorageProvider';
import { useAccountContext } from '../../account/AccountProvider';
import { onRelationshipEnded, pruneTrainerStores } from './trainer-stores';
import { trialsAccountKey } from './trial-state';

/**
 * Mounted once by the host. Takes a person's note and kept sends off the phone when this phone ends that relationship
 * through `TrainerActions`, whether or not either page is open. A relationships read never deletes anything: a saved or
 * partial list is not proof that a relationship ended, and deleting on it could take notes of people still accepted.
 * A relationship the other person ended is simply no longer listed, so its entries are not shown; accepting the same
 * person again is a new relationship and starts empty.
 */
export function useTrainerStoresPrune() {
  const storage = useLocalStorage();
  const connection = useAccountContext().dataReader;
  const accountKey = connection ? trialsAccountKey(connection.origin, connection.userId) : null;
  const scoped = useMemo(() => (connection ? storage.account(connection.origin, connection.userId) : null), [storage, connection]);
  useEffect(() => {
    if (!scoped) return;
    return onRelationshipEnded((ended) => void pruneTrainerStores(scoped, accountKey, (id) => id !== ended));
  }, [scoped, accountKey]);
}
export function TrainerStoresPruner() {
  useTrainerStoresPrune();
  return null;
}
