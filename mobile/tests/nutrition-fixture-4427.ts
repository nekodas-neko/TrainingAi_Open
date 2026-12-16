// Shared by the #4427 and #4428 tests: a nutrition store, its resources and a counting server.
import { z } from 'zod';
import { NutritionStore } from '../src/features/nutrition/data/NutritionStore.ts';
import { nutritionChangeRelay } from '../src/features/nutrition/data/nutrition-changes.ts';
import {
  foodSchema,
  mealTypeSchema,
  scaledLog,
} from '../src/features/nutrition/data/models.ts';
import {
  WorkoutResources,
  type ResourceSpec,
} from '../src/features/workouts/data/WorkoutResources.ts';

export const date = '2026-10-11';
export const now = () => Date.parse(date + 'T03:00:00Z');
export const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const mealType = mealTypeSchema.parse({
  id: id(100),
  name: 'Lunch',
  emoji: '🥗',
  sortOrder: 0,
  timeStartHour: 11,
  timeEndHour: 15,
  required: true,
  remindersEnabled: false,
});
export const rice = foodSchema.parse({
  id: id(101),
  name: 'Rice',
  source: 'manual',
  servingSizeG: 100,
  calories: 130,
  proteinG: 2,
  carbsG: 29,
  fatG: 1,
});

export const energy = (day: string): ResourceSpec<unknown> => ({
  path: '/api/nutrition/energy-balance',
  query: { date: day },
  schema: z.unknown(),
});
export const search = (q: string): ResourceSpec<unknown> => ({
  path: '/api/nutrition/food-search',
  query: { q, region: 'AU' },
  schema: z.unknown(),
});
export const library = (q: string): ResourceSpec<unknown> => ({
  path: '/api/nutrition/food-items',
  query: { q },
  schema: z.unknown(),
});
const readKey = (path: string, query?: Record<string, string>) =>
  path + (query ? '?' + new URLSearchParams(query).toString() : '');

// `publishWindowMs` 0 wakes readers at every publish, for a test that acts on a step in between.
export function setup(clock: () => number = now, publishWindowMs?: number) {
  const disk = new Map<string, string>();
  // Held until released: every write to the phone's storage.
  let writeGate: Promise<void> | null = null;
  // Called as each write to the phone's storage begins, so a test can act in the middle of one.
  let writeHook: (() => void) | null = null;
  const storage = {
    get: async (key: string) => disk.get(key) ?? null,
    set: async (key: string, value: string) => {
      writeHook?.();
      if (writeGate) {
        await writeGate;
      }
      disk.set(key, value);
    },
    remove: async (key: string) => void disk.delete(key),
  };
  const reads = new Map<string, number>();
  const foods = [rice];
  const logs: ReturnType<typeof scaledLog>[] = [];
  const choices = new Map<string, unknown>();
  let pushes = 0;
  let statusPosts = 0;
  let lose = false;
  const refuse = new Set<string>();
  const sentIds: string[] = [];
  const batchSizes: number[] = [];
  // Held until released: the meal-status post.
  let statusGate: Promise<void> | null = null;
  // Held until released: the food-log read `hold` names.
  let gate: Promise<void> | null = null;
  // Held until released: the upload of a queued change.
  let pushGate: Promise<void> | null = null;
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: 'Australia/Brisbane',
    get: async (path: string, query?: Record<string, string>): Promise<unknown> => {
      const key = readKey(path, query);
      reads.set(key, (reads.get(key) ?? 0) + 1);
      if (path.endsWith('food-logs')) {
        const snapshot = logs.filter((l) => !query?.date || l.date === query.date);
        if (gate) {
          await gate;
        }
        return snapshot;
      }
      return path.endsWith('meal-types')
        ? [mealType]
        : path.endsWith('/food-items') && !query
          ? foods.slice()
          : path.endsWith('meal-statuses')
            ? {
                date: query?.date ?? date,
                statuses: [...choices.values()].filter(
                  (c) => (c as { date: string }).date === (query?.date ?? date),
                ),
              }
            : path.endsWith('targets')
              ? {}
              : path.endsWith('day-checkin')
                ? null
                : path.endsWith('/api/supplements')
                  ? []
                  : path.endsWith('plan-meal-answers')
                    ? { answers: [] }
                    : path.includes('energy-balance') || path.includes('food-search')
                      ? { ok: true }
                      : [];
    },
    post: async (path: string, body: unknown) => {
      if (path.endsWith('meal-statuses')) {
        if (statusGate) {
          await statusGate;
        }
        statusPosts++;
        const choice = body as { date: string; mealTypeId: string };
        choices.set(`${choice.date}:${choice.mealTypeId}`, choice);
        return { success: true };
      }
      if (pushGate) {
        await pushGate;
      }
      pushes++;
      const errors: { id: string; domain: string; date: string; error: string }[] = [];
      let processed = 0;
      const batch = (
        body as {
          mutations: { id: string; domain: string; date: string; payload: Record<string, unknown> }[];
        }
      ).mutations;
      batchSizes.push(batch.length);
      for (const op of batch) {
        sentIds.push(op.id);
        if (refuse.has(String(op.payload.id))) {
          errors.push({ id: op.id, domain: op.domain, date: op.date, error: 'refused' });
          continue;
        }
        processed++;
        if (op.domain === 'food_items' && !foods.some((x) => x.id === op.payload.id)) {
          foods.push(foodSchema.parse(op.payload));
        }
        if (op.domain === 'food_logs') {
          const at = logs.findIndex((x) => x.id === op.payload.id);
          if (at >= 0) {
            logs.splice(at, 1);
          }
          if (!op.payload.deleted) {
            logs.push(
              scaledLog(foods.find((x) => x.id === op.payload.foodItemId)!, {
                ...op.payload,
                date: op.date,
              } as Parameters<typeof scaledLog>[1]),
            );
          }
        }
      }
      if (lose) {
        lose = false;
        throw new Error('answer lost');
      }
      return { processed, errors };
    },
  };
  // The relay's timer is held by hand so a test decides when its window closes.
  const timers = { handle: 0, run: null as null | (() => void) };
  const resources = new WorkoutResources(storage, connection as never, clock);
  let settling: Promise<unknown> = Promise.resolve();
  const relay = nutritionChangeRelay(
    {
      invalidate: (paths, keep) => resources.invalidate(paths, keep),
      refreshVisible: () => (settling = resources.refreshVisible()),
    },
    1000,
    {
      set: (run) => {
        timers.run = run;
        return ++timers.handle;
      },
      clear: () => {
        timers.run = null;
      },
    },
  );
  const store = new NutritionStore(storage, connection as never, (() => {
    let n = 1;
    return () => id(n++);
  })(), relay.notify, clock, publishWindowMs);
  return {
    disk,
    // A second store over the same phone storage: the app closed and opened again.
    reopen: () =>
      new NutritionStore(storage, connection as never, (() => {
        let n = 5000;
        return () => id(n++);
      })(), relay.notify, clock, publishWindowMs),
    resources,
    store,
    connection,
    relay,
    reads,
    logs,
    foods,
    timers,
    pushes: () => pushes,
    statusPosts: () => statusPosts,
    refuse,
    sentIds,
    batchSizes,
    loseNextAnswer: () => void (lose = true),
    holdStatus: (promise: Promise<void> | null) => void (statusGate = promise),
    choices,
    holdPush: (promise: Promise<void> | null) => void (pushGate = promise),
    hold: (promise: Promise<void> | null) => void (gate = promise),
    holdWrites: (promise: Promise<void> | null) => void (writeGate = promise),
    onWrite: (hook: (() => void) | null) => void (writeHook = hook),
    settle: async () => {
      // Close the relay's window until nothing more was folded into it.
      while (timers.run) {
        const close = timers.run;
        timers.run = null;
        close();
        await settling;
      }
      await settling;
    },
    async open() {
      await store.initialize();
      await store.refresh('mealTypes', date);
      await store.refresh('foods', date);
      await store.refresh('logs', date);
    },
    count: (path: string, query?: Record<string, string>) => reads.get(readKey(path, query)) ?? 0,
    total: () => [...reads.values()].reduce((a, b) => a + b, 0),
  };
}

