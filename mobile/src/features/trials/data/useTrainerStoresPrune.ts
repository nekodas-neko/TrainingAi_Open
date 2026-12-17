import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { useLocalStorage } from '../../../core/storage/StorageProvider';
import { useAccountContext } from '../../account/AccountProvider';
import { useWorkoutResources } from '../../workouts/data/WorkoutDataProvider';
import { onRelationshipEnded, pruneTrainerStores } from './trainer-stores';
import { relationshipsSpec } from './trainer-models';
import { peopleGroups } from './trainer-view';
import { trialsAccountKey } from './trial-state';
import { useTrialGateQuiet } from './useTrials';

const noSubscribe = () => () => undefined;
const nothingRead = { data: null };

/**
 * Mounted once by the host. Keeps the trainer's notes and kept sends to the people still accepted, whether or not
 * either page is open: when a relationship is ended through `TrainerActions` at once, and whenever the relationships
 * read lands with one of the two Trials on. It only watches what is already loaded: it requests nothing itself.
 */
export function useTrainerStoresPrune() {
  const storage = useLocalStorage();
  const connection = useAccountContext().dataReader;
  const resources = useWorkoutResources();
  const notesOn = useTrialGateQuiet('trainee-notes') === 'on';
  const sentOn = useTrialGateQuiet('what-i-sent') === 'on';
  const on = notesOn || sentOn;
  const accountKey = connection ? trialsAccountKey(connection.origin, connection.userId) : null;
  const scoped = useMemo(() => (connection ? storage.account(connection.origin, connection.userId) : null), [storage, connection]);
  const data = useSyncExternalStore(
    resources?.subscribe ?? noSubscribe,
    () => resources?.state(relationshipsSpec) ?? nothingRead,
    () => nothingRead,
  ).data;
  useEffect(() => {
    if (!scoped) return;
    return onRelationshipEnded((ended) => void pruneTrainerStores(scoped, accountKey, (id) => id !== ended));
  }, [scoped, accountKey]);
  useEffect(() => {
    if (!on || !scoped || !data || !connection) return;
    const accepted = new Set(peopleGroups(data, connection.userId).trainees.map((row) => row.id));
    void pruneTrainerStores(scoped, accountKey, (id) => accepted.has(id));
  }, [on, scoped, accountKey, data, connection]);
}

export function TrainerStoresPruner() {
  useTrainerStoresPrune();
  return null;
}
