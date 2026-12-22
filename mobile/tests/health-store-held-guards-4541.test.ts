// #4541 (items 3 and 4). A held body is trusted only if it is unmarked and dated today, and four
// guards of the per-figure hold are pinned by a test each. Made-up numbers throughout.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HealthStore } from '../src/features/health/data/HealthStore.ts';

const D1 = '2026-12-10';
const noon = Date.parse('2026-12-10T02:00:00Z'); // noon in Brisbane

type Over = {
  calories?: number;
  energy?: number;
  steps?: number;
  weightKg?: number;
  waterMl?: number;
  weekCalories?: number;
  weekSteps?: number;
  degraded?: string[];
  trend?: number[] | null;
  corrected?: number | null;
};
// A whole answer for the day; `over` moves single figures so each test says which one it cares about.
function answer(o: Over = {}, day = D1) {
  const weightKg = o.weightKg ?? 80;
  const row = {
    date: day,
    weightKg,
    bodyFat: 20,
    bodyFatCorrected: o.corrected === undefined ? 21 : o.corrected,
    steps: o.steps ?? 5000,
    calories: o.calories ?? 1800,
    protein: 120,
    carb: 200,
    fat: 60,
    waterMl: o.waterMl ?? 500,
  };
  return {
    today: row,
    recent: [row],
    latestWeightKg: weightKg,
    latestWeightDate: day,
    activeEnergyKcalToday: o.energy ?? 600,
    weightTrend: o.trend === undefined ? [{ date: day, weightKg }] : o.trend === null ? null : o.trend.map((w, i) => ({ date: `2026-12-0${i + 1}`, weightKg: w })),
    bodyFatCalibration: { offsetPct: 1, pairCount: 4 },
    weekToDate: { steps: o.weekSteps ?? (o.steps ?? 5000) * 3, calories: o.weekCalories ?? 9000, waterMl: 1500 },
    ...(o.degraded ? { degraded: o.degraded } : {}),
  };
}
type Answer = ReturnType<typeof answer>;
const bodyOf = (s: HealthStore) => s.getSnapshot().body as unknown as Answer;

function health(replies: () => unknown, opts: { userId?: string; storage?: Map<string, string>; start?: number } = {}) {
  const records = opts.storage ?? new Map<string, string>();
  const storage = {
    get: async (k: string) => records.get(k) ?? null,
    set: async (k: string, v: string) => void records.set(k, v),
    remove: async (k: string) => void records.delete(k),
  };
  let clock = opts.start ?? noon;
  let reads = 0;
  let n = 1;
  const posts: { id: string }[] = [];
  const offline = { posts: false };
  const connection = {
    origin: 'https://example.com',
    userId: opts.userId ?? 'one',
    timezone: 'Australia/Brisbane',
    get: async (path: string) => {
      if (path === '/api/body-metadata') {
        reads++;
        return replies();
      }
      return [];
    },
    post: async (_path: string, body: unknown) => {
      if (offline.posts) throw new Error('offline');
      posts.push(...(body as { mutations: { id: string }[] }).mutations);
      return { processed: 1, errors: [] };
    },
  };
  const open = () =>
    new HealthStore(storage, connection, () => `10000000-0000-4000-8000-${String(n++).padStart(12, '0')}`, () => {}, () => clock);
  return { open, advance: (ms: number) => (clock += ms), reads: () => reads, posts, offline, records };
}

// A store holding the good answer, ready for the marked one.
async function held(next: { value: unknown }, first: Over = {}) {
  next.value = answer(first);
  const h = health(() => next.value);
  const store = h.open();
  await store.refresh();
  h.advance(6 * 60_000);
  return { h, store };
}


// Saves a hand-damaged held copy over a real one, then reopens and reads a marked answer.
async function withDamagedHold(damage: (saved: { held: unknown; heldAt: number }, answerOf: typeof answer) => void) {
  const next = { value: null as unknown };
  const { h, store } = await held(next);
  next.value = answer({ calories: 0, energy: 0, degraded: ['workouts'] });
  await store.refresh(true);
  const [key, raw] = [...h.records.entries()].find(([, v]) => v.includes('"held"'))!;
  const saved = JSON.parse(raw);
  damage(saved, answer);
  h.records.set(key, JSON.stringify(saved));
  const reopened = h.open();
  await reopened.initialize();
  h.advance(31_000);
  await reopened.refresh(true);
  return reopened;
}

test('a held body dated yesterday does not stand in, whatever its heldAt says', async () => {
  const store = await withDamagedHold((saved, a) => {
    saved.held = a({ energy: 999 }, '2026-12-09');
    saved.heldAt = noon + 60_000;
  });
  assert.equal(bodyOf(store).activeEnergyKcalToday, 0);
});

test('a held body that itself carries a mark does not stand in', async () => {
  const store = await withDamagedHold((saved, a) => {
    saved.held = a({ energy: 999, degraded: ['food'] });
    saved.heldAt = noon + 60_000;
  });
  assert.equal(bodyOf(store).activeEnergyKcalToday, 0);
});

test('a normal held copy still holds after a restart', async () => {
  const store = await withDamagedHold(() => {});
  assert.equal(bodyOf(store).activeEnergyKcalToday, 600);
});

// Four guards of the per-figure hold that nothing noticed losing (#4541 item 4).
type Row = { bodyFat?: number | null; bodyFatCorrected?: number | null; deviceSteps?: number | null };
function withRow(base: ReturnType<typeof answer>, patch: Row) {
  const today = { ...base.today, ...patch };
  return { ...base, today, recent: [today] };
}

test('a corrected body fat belongs to its own reading: a marked answer with another reading drops it', async () => {
  const next = { value: null as unknown };
  const { store } = await held(next);
  next.value = withRow(answer({ corrected: null, degraded: ['body fat'] }), { bodyFat: 18 });
  await store.refresh(true);
  assert.equal(bodyOf(store).today.bodyFat, 18);
  assert.equal(bodyOf(store).today.bodyFatCorrected, null);
});

test('the same reading keeps its held corrected figure', async () => {
  const next = { value: null as unknown };
  const { store } = await held(next);
  next.value = answer({ corrected: null, degraded: ['body fat'] });
  await store.refresh(true);
  assert.equal(bodyOf(store).today.bodyFatCorrected, 21);
});

test('a marked readback after an upload goes back through the backoff: no read on the next timer tick', async () => {
  const next = { value: null as unknown };
  const { h, store } = await held(next);
  next.value = answer({ energy: 0, degraded: ['workouts'] });
  await store.logMetric('steps', 7000, D1);
  await store.sync();
  const reads = h.reads();
  await store.retryMarked();
  assert.equal(h.reads(), reads, 'inside the backoff');
  h.advance(31_000);
  await store.retryMarked();
  assert.equal(h.reads(), reads + 1, 'read again once it allows');
});

test('the timer never reads a good body, even when the view is stale', async () => {
  const next = { value: null as unknown };
  const { h, store } = await held(next);
  h.advance(30 * 60_000);
  const reads = h.reads();
  await store.retryMarked();
  assert.equal(h.reads(), reads);
});

test('device steps take the higher of the held and the new count, as steps do', async () => {
  const next = { value: null as unknown };
  const base = (n: number) => withRow(answer({ degraded: ['activity'] }), { deviceSteps: n });
  next.value = withRow(answer(), { deviceSteps: 3000 });
  const h = health(() => next.value);
  const store = h.open();
  await store.refresh();
  h.advance(6 * 60_000);
  next.value = base(4000);
  await store.refresh(true);
  assert.equal((bodyOf(store).today as Row).deviceSteps, 4000, 'higher: the new count shows');
  h.advance(31_000);
  next.value = base(2000);
  await store.refresh(true);
  assert.equal((bodyOf(store).today as Row).deviceSteps, 3000, 'lower: the held count stands');
});

// A day with no entries has no row for the day, so there is no date on the body to check: the hold
// then rests on when it was answered alone (#4541 keeps the follow-up).
test('a held body with no row for the day still stands in', async () => {
  const store = await withDamagedHold((saved, a) => {
    saved.held = { ...a({ energy: 700 }), today: null };
    saved.heldAt = noon + 60_000;
  });
  assert.equal(bodyOf(store).activeEnergyKcalToday, 700);
});
