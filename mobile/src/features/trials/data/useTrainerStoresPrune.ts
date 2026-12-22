import { useEffect, useMemo } from 'react';
import { useLocalStorage } from '../../../core/storage/StorageProvider';
import { useAccountContext } from '../../account/AccountProvider';
import { useWorkoutResources } from '../../workouts/data/WorkoutDataProvider';
import { checkHeldRelationships } from './trainer-held';
import { relationshipsSpec } from './trainer-models';
import { onRelationshipEnded, pruneTrainerStores } from './trainer-stores';
import { trialsAccountKey } from './trial-state';

// Several hosts are mounted at once (one per open screen): each answer is checked once.
const checked = new WeakSet<object>();

/**
 * Mounted by the host beside every open screen. Takes a person's note and kept sends off the phone when the
 * relationship has ended: at once when this phone ends it through `TrainerActions`, and otherwise when the server says
 * so (#4943). The relationships read only prompts the question, and only once it was answered live: what a list holds
 * or lacks deletes nothing.
 */
export function useTrainerStoresPrune() {
  const storage = useLocalStorage();
  const resources = useWorkoutResources();
  const connection = useAccountContext().dataReader;
  const accountKey = connection ? trialsAccountKey(connection.origin, connection.userId) : null;
  const scoped = useMemo(() => (connection ? storage.account(connection.origin, connection.userId) : null), [storage, connection]);
  useEffect(() => {
    if (!scoped) return;
    return onRelationshipEnded((ended) => void pruneTrainerStores(scoped, accountKey, (id) => id !== ended));
  }, [scoped, accountKey]);
  useEffect(() => {
    if (!scoped || !resources || resources.connection.userId !== connection?.userId) return;
    const look = () => {
      const read = resources.state(relationshipsSpec);
      if (!read.data || read.saved !== false || read.loading || read.refreshing || checked.has(read.data)) return;
      checked.add(read.data);
      // A failure leaves everything on the phone; the next live read asks again.
      void checkHeldRelationships(scoped, accountKey, resources, read.data.asTrainer).catch(() => undefined);
    };
    look();
    return resources.subscribe(look);
  }, [scoped, accountKey, resources, connection]);
}
export function TrainerStoresPruner() {
  useTrainerStoresPrune();
  return null;
}
