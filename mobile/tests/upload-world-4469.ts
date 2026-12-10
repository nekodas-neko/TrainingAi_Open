// #4469 item 3: seven stores, each holding one queued change for /api/sync/push, behind one counting
// connection. Made-up values only. Shared by the pacer's tests and the measurement run.
import { ApiError } from '../src/features/account/api/client.ts';
import type { AccountConnection } from '../src/features/account/session.ts';
import { HealthStore } from '../src/features/health/data/HealthStore.ts';
import { HomeStore } from '../src/features/home/data/HomeStore.ts';
import { ActivityStore } from '../src/features/activities/data/ActivityStore.ts';
import { NutritionStore } from '../src/features/nutrition/data/NutritionStore.ts';
import { HistoryOutbox } from '../src/features/workouts/data/HistoryOutbox.ts';
import { TrainingStore } from '../src/features/workouts/data/TrainingStore.ts';
import { WorkoutJournalStore } from '../src/features/workouts/logging/WorkoutJournalStore.ts';
import { pacedPush, queueConnection, type UploadPacer } from '../src/core/sync/UploadPacer.ts';
import { loggingFixture, programId, exerciseId } from './logging-fixture.ts';

const id = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const day = '2026-10-10';

function memory() {
  const values = new Map<string, string>();
  return {
    get: async (key: string) => values.get(key) ?? null,
    set: async (key: string, value: string) => void values.set(key, value),
    remove: async (key: string) => void values.delete(key),
  };
}

export type Answer = 'ok' | '429' | '503' | 'down';
export type Attempt = { at: number; store: string };
export const STORE_NAMES = [
  'journal',
  'training',
  'history',
  'health',
  'home',
  'activities',
  'nutrition',
] as const;
export type StoreName = (typeof STORE_NAMES)[number];

const domainStore: Record<string, StoreName> = {
  workout_log: 'journal',
  complete_workout: 'journal',
  injuries: 'training',
  exercise_log_delete: 'history',
  exercise_log_edit: 'history',
  body_metrics: 'health',
  water_logs: 'health',
  mood_logs: 'home',
  activity_logs: 'activities',
  supplement_logs: 'nutrition',
};

export async function world(pacer?: UploadPacer, now: () => number = Date.now) {
  const attempts: Attempt[] = [];
  const state: {
    answer: Answer;
    retryAfterSeconds?: number;
    refuse?: string;
    /** A queue's own answer, over `answer`: one queue's route failing while the others' work. */
    per?: Partial<Record<StoreName, Answer>>;
  } = { answer: 'down' };
  const confirmed: string[] = [];
  let seq = 1;
  const uuid = () => id(seq++);
  const base = loggingFixture();
  const send = async (path: string, body: unknown) => {
    if (path !== '/api/sync/push') return { ok: true };
    const mutation = (body as { mutations: { id: string; domain: string; date: string }[] })
      .mutations[0];
    const store = domainStore[mutation.domain] ?? (mutation.domain as StoreName);
    attempts.push({ at: now(), store });
    const answer = state.per?.[store] ?? state.answer;
    if (answer === 'down') throw new Error('Network request failed');
    if (state.refuse && mutation.domain === state.refuse) {
      return {
        processed: 0,
        errors: [{ id: mutation.id, domain: mutation.domain, date: mutation.date, error: 'No matching row' }],
      };
    }
    if (answer === '429' || answer === '503') {
      const failure = new ApiError(answer === '429' ? 429 : 503, undefined, undefined, path, true);
      if (state.retryAfterSeconds !== undefined) {
        (failure as ApiError & { retryAfterMs?: number }).retryAfterMs = state.retryAfterSeconds * 1000;
      }
      throw failure;
    }
    confirmed.push(store);
    return { processed: 1, errors: [] };
  };
  // False once the account is signed out: an answer that lands after it paces nothing, as in session.ts.
  let signedIn = true;
  const connection = {
    ...base.connection,
    get: async (path: string, query?: Record<string, string>) => base.connection.get(path, query),
    // The session's wrapper, as `session.ts` puts it around the push route.
    post: (path: string, body: unknown) =>
      pacer && path === '/api/sync/push'
        ? pacedPush(() => send(path, body), pacer, () => signedIn)
        : send(path, body),
    patch: send,
  } as unknown as AccountConnection;

  const queued = (name: string) => (pacer ? queueConnection(connection, name, pacer) : connection);
  const journal = new WorkoutJournalStore(memory(), queued('journal'), uuid, now);
  const training = new TrainingStore(memory(), queued('training'), uuid, () => {}, now);
  const history = new HistoryOutbox(memory(), queued('history'), uuid, () => {}, now);
  const health = new HealthStore(memory(), queued('health'), uuid, () => {}, now);
  const home = new HomeStore(memory(), queued('home'), uuid, () => {}, now);
  const activities = new ActivityStore(memory(), queued('activities'), uuid, () => {}, now);
  const nutrition = new NutritionStore(memory(), queued('nutrition'), uuid);

  await Promise.all([journal, training, history, health, home, activities, nutrition].map((s) => s.initialize()));
  // One queued change in each, while the route is down.
  const workout = await journal.start(base.session, programId);
  const set = journal.getSnapshot().data.workouts[0].exercises[0].sets[0];
  journal.updateSet(workout!, exerciseId, set.id, 'weight', '60');
  await journal.startSet(workout!, exerciseId, set.id);
  await journal.recordSet(workout!, exerciseId, set.id);
  await journal.finish(workout!);
  await training.saveInjury({ muscleName: 'Shoulder', severity: 'mild', startedDate: day, notes: null } as never);
  await history.enqueue('exercise_log_delete', day, { exerciseLogId: id(900) });
  await health.addWater(250, day);
  await home.saveMood(day, { energyLevel: 'good', soreMuscles: [], bodyState: [], suggestedSoreMuscles: [] });
  await activities.recordCompleted(
    { id: 'treadmill', label: 'Treadmill', icon: 'PersonSimpleWalk', isDistanceBased: false },
    20,
  );
  await activities.save('Australia/Brisbane');
  await nutrition.logSupplement({ id: id(800), loggedToday: false, defaultAmount: 1 } as never, day);
  const syncs: Record<StoreName, () => Promise<void>> = {
    journal: () => journal.sync(),
    training: () => training.sync(),
    history: () => history.sync(),
    health: () => health.sync(),
    home: () => home.sync(),
    activities: () => activities.sync(),
    nutrition: () => nutrition.sync(),
  };
  const queuedChanges = (): Record<StoreName, number> => ({
    journal: journal.getSnapshot().data.workouts.filter((w) => w.pending.length).length,
    training: training.getSnapshot().operations.length,
    history: history.getSnapshot().operations.length,
    health: health.getSnapshot().operations.length,
    home: home.getSnapshot().operations.length,
    activities: activities.getSnapshot().rows.filter((r) => r.pending).length,
    nutrition: nutrition.getSnapshot().operations.length,
  });
  const signOut = () => {
    signedIn = false;
  };
  const cancelAll = () =>
    [journal, training, history, health, home, activities, nutrition].forEach((s) => s.cancel());
  return { state, attempts, syncs, queued: queuedChanges, confirmed, signOut, cancelAll, stores: { journal, training, history, health, home, activities, nutrition } };
}
export type World = Awaited<ReturnType<typeof world>>;
