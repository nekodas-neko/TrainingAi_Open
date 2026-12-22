import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';
import { waitingCount } from '../../activities/data/sync-health.ts';
import { ActivityStore } from '../../activities/data/ActivityStore.ts';
import { ScaleOutbox } from '../../devices/scale/ScaleOutbox.ts';
import { HrOutbox } from '../../devices/strap/HrOutbox.ts';
import { AppleHealthImportStore } from '../../health/data/AppleHealthImportStore.ts';
import { HealthConnectImportStore } from '../../health/data/HealthConnectImportStore.ts';
import { HealthStore } from '../../health/data/HealthStore.ts';
import { HomeStore } from '../../home/data/HomeStore.ts';
import { NutritionStore } from '../../nutrition/data/NutritionStore.ts';
import { HistoryOutbox } from '../../workouts/data/HistoryOutbox.ts';
import { TrainingStore } from '../../workouts/data/TrainingStore.ts';
import { WorkoutJournalStore } from '../../workouts/logging/WorkoutJournalStore.ts';
import { pendingChanges } from './device-uploads.ts';

/**
 * #4721. What the sign-out sheet would count as waiting to upload, for an account that is not signed
 * in. Its own stores read its saved queues and `pendingChanges` adds them up, so there is one count.
 * Nothing is saved and nothing is sent. Throws when the phone's storage cannot be read.
 */
export async function countUnsentChanges(saved: ScopedStorage, origin: string, userId: string): Promise<number> {
  const { storage, readFailure } = inMemory(saved);
  // A call that never answers: the stores start a sync once they open, and it must go nowhere.
  const never = () => new Promise<never>(() => {});
  const connection = {
    origin,
    userId,
    timezone: null,
    get: never,
    post: never,
    put: never,
    patch: never,
    delete: never,
  };
  const id = () => 'unsent-count';
  const ignore = () => {};
  const health = new HealthStore(storage, connection, id);
  const home = new HomeStore(storage, connection, id);
  const nutrition = new NutritionStore(storage, connection, id, ignore, Date.now, 0);
  const training = new TrainingStore(storage, connection, id, ignore);
  const journal = new WorkoutJournalStore(storage, connection, id);
  const healthConnect = new HealthConnectImportStore(storage, connection, {} as never);
  const appleHealth = new AppleHealthImportStore(storage, connection, never);
  const activities = new ActivityStore(storage, connection, id, ignore);
  const history = new HistoryOutbox(storage, connection, id, ignore);
  const strap = new HrOutbox(storage, connection);
  const scale = new ScaleOutbox(storage, connection);
  // A store that cannot open its record says so itself and counts nothing, as it does signed in.
  await Promise.allSettled(
    [health, home, nutrition, training, journal, healthConnect, appleHealth, activities, history].map(
      (store) => store.initialize(),
    ),
  );
  await Promise.all([strap.open(), scale.open()]);
  if (readFailure()) throw readFailure();
  return pendingChanges({
    health: health.getSnapshot(),
    home: home.getSnapshot(),
    nutrition: nutrition.getSnapshot(),
    training: training.getSnapshot(),
    journal: journal.getSnapshot(),
    imported: { pending: healthConnect.getSnapshot().pending + appleHealth.getSnapshot().pending },
    activities: { pending: waitingCount(activities.getSnapshot()) },
    history: history.getSnapshot(),
    devices: { strapSamples: strap.pending(), scaleReadings: scale.pending() },
  });
}

/**
 * The account's storage with every write kept in memory. A store may rewrite its record as it opens,
 * and the account's own data has to stay as it was until the person has answered.
 */
function inMemory(saved: ScopedStorage) {
  const changed = new Map<string, string | null>();
  let failure: unknown = null;
  const read = async <T>(work: () => Promise<T>) => {
    try {
      return await work();
    } catch (error) {
      failure ??= error;
      throw error;
    }
  };
  const get = async (key: string) =>
    changed.has(key) ? changed.get(key)! : read(() => saved.get(key));
  const storage: ScopedStorage = {
    get,
    set: async (key, value) => void changed.set(key, value),
    remove: async (key) => void changed.set(key, null),
    getMany: async (keys) => {
      const found = new Map<string, string>();
      for (const key of keys) {
        const value = await get(key);
        if (value !== null) found.set(key, value);
      }
      return found;
    },
    keys: async (prefix) => {
      const all = new Set(await read(async () => (await saved.keys?.(prefix)) ?? []));
      for (const [key, value] of changed) {
        if (!key.startsWith(prefix)) continue;
        if (value === null) all.delete(key);
        else all.add(key);
      }
      return [...all].sort();
    },
    setMany: async (entries) => {
      for (const [key, value] of entries) changed.set(key, value);
    },
  };
  return { storage, readFailure: () => failure };
}
