// Shared rig for the #4557 Start tests: the real journal store and resource layer over fakes; made-up numbers.
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { sessionPreparationSpec } from '../src/features/workouts/data/models.ts';
import { WorkoutJournalStore } from '../src/features/workouts/logging/WorkoutJournalStore.ts';
import { noon } from './held-spec-lifecycle.ts';
import { loggingFixture, programId, sessionId } from './logging-fixture.ts';
import { sqliteFixture } from './storage-fixture.ts';

export const lost = ['starting estimates'];
export type Reply = unknown | Error | 'never';

export async function rig(t: { after: (f: () => void) => void }, retryMs = 5_000, start = noon) {
  const f = loggingFixture();
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = await createLocalStorage(db.database);
  const scope = storage.account(f.connection.origin, f.connection.userId);
  const journalStorage = new Map<string, string>();
  let clock = start;
  const replies: Reply[] = [];
  let live: Reply = f.response; // what every read returns when `replies` is empty
  let reads = 0;
  const queries: Array<Record<string, string> | undefined> = [];
  const others = new Map<string, unknown>(); // answers for another session's preview
  const base = f.connection.get;
  const connection = {
    ...f.connection,
    get: async (path: string, query?: Record<string, string>) => {
      if (path === '/api/workout-data' && query?.tab === sessionId) {
        reads++;
        queries.push(query);
        const next = replies.length ? replies.shift()! : live;
        if (next instanceof Error) throw next;
        if (next === 'never') return new Promise(() => {});
        return next;
      }
      if (path === '/api/workout-data' && query?.tab && others.has(query.tab)) return others.get(query.tab);
      return base(path, query);
    },
  };
  const resources = new WorkoutResources(scope, connection, () => clock);
  const store = new WorkoutJournalStore(
    { get: async (k) => journalStorage.get(k) ?? null, set: async (k, v) => void journalStorage.set(k, v), remove: async (k) => void journalStorage.delete(k) },
    connection,
    f.uuid,
    () => clock,
    () => {},
    { heldPreview: (id, deload) => resources.heldGoodCopy(sessionPreparationSpec(id, deload)), retryMs },
  );
  await store.initialize();
  const answer = (rm: number, marked: boolean, mutate?: (r: any) => void) => {
    const r = JSON.parse(JSON.stringify(f.response));
    r.exercises[0].estimated1rm = rm;
    if (marked) r.degraded = lost;
    mutate?.(r);
    return r;
  };
  const preview = async (reply: unknown) => {
    replies.push(reply);
    await resources.load(sessionPreparationSpec(sessionId), true);
  };
  const started = async (options: { aiDeload?: boolean } = {}) => {
    const id = await store.start(f.session, programId, false, options as never);
    const workout = store.getSnapshot().data.workouts.find((w) => w.id === id);
    return { id, workout: workout && JSON.stringify({ ...workout, id: 0, startedAt: 0, createdAt: 0, updatedAt: 0 }) };
  };
  return {
    f, store, resources, answer, preview, started, replies,
    reads: () => reads,
    queries,
    others,
    setLive: (r: Reply) => (live = r),
    advance: (ms: number) => (clock += ms),
    rm: () => (store.getSnapshot().data.workouts[0]?.exercises[0] as any)?.estimated1rm,
  };
}

export const heldRm = 100;
export const markedRm = 60;
export const rmOf = (json: string | undefined | null) => (json ? (JSON.parse(json).exercises[0] as any).estimated1rm : undefined);

