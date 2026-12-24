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
import type { UnsentChanges } from '../../account/device-record.ts';
import { readTrialState, trialNotesCount } from '../../trials/data/trial-state.ts';
import { pendingChanges, phoneOnlyLines, type PhoneOnlySources } from './device-uploads.ts';

/** One signed-out account's share of the question asked before it is removed. */
export type AccountUnsent = {
  count: number;
  workouts: PhoneOnlySources['journal']['data']['workouts'];
  trialNotes: number;
  unreadable: { workouts: boolean; trialNotes: boolean };
};

/** Every account's share as one question, in the sign-out sheet's words (#4971). */
export function unsentAcross(accounts: readonly AccountUnsent[]): UnsentChanges {
  const sum = (of: (account: AccountUnsent) => number) => accounts.reduce((total, row) => total + of(row), 0);
  const phoneOnly = phoneOnlyLines({
    journal: { data: { workouts: accounts.flatMap((account) => account.workouts) } },
    trialNotes: sum((account) => account.trialNotes),
  });
  // What cannot be read cannot be counted, and may still be there: it is named, so the person is asked.
  if (accounts.some((account) => account.unreadable.workouts))
    phoneOnly.push('A saved workout on this phone could not be read.');
  if (accounts.some((account) => account.unreadable.trialNotes))
    phoneOnly.push('Trials notes on this phone could not be read.');
  return { count: sum((account) => account.count), phoneOnly };
}

/**
 * #4721. What the sign-out sheet would count as waiting to upload, for an account that is not signed
 * in, and what only this phone holds for it (#4971). Its own stores read its saved queues and
 * `pendingChanges` adds them up, so there is one count. Nothing is saved and nothing is sent. Throws
 * when the phone's storage cannot be read; unreadable Trials notes are reported instead.
 */
export async function countUnsentChanges(saved: ScopedStorage, origin: string, userId: string): Promise<AccountUnsent> {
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
  const count = pendingChanges({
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
  let trialNotes = 0;
  let trialsUnreadable = false;
  try {
    trialNotes = trialNotesCount(await readTrialState(storage));
  } catch {
    trialsUnreadable = true;
  }
  const { data, ready, kept } = journal.getSnapshot();
  return {
    count,
    workouts: data.workouts,
    trialNotes,
    unreadable: { workouts: !ready || kept.length > 0, trialNotes: trialsUnreadable },
  };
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
