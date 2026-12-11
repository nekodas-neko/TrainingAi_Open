// #4528. When /api/body-metadata marks an answer (`degraded` names the reads that failed), the Health
// store takes every figure NOT behind a named read from the new answer and keeps the held good copy's
// value only for the figures behind one. Made-up numbers throughout.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { HELD_COPY_MS } from '../src/features/workouts/data/WorkoutResources.ts';
import { HealthStore, overlayBody } from '../src/features/health/data/HealthStore.ts';
import { READ_FIGURES } from '../src/features/health/data/held-body.ts';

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

test('a food logged while the workouts read is failing shows at once, and the burn does not drop', async () => {
  const next = { value: null as unknown };
  const { store } = await held(next);
  // The food read worked: the new meal is in; the workouts read did not, so the burn is lower.
  next.value = answer({ calories: 2300, energy: 90, degraded: ['workouts'] });
  await store.invalidateRecords();
  assert.equal(bodyOf(store).today.calories, 2300, 'eaten goes up');
  assert.equal(bodyOf(store).activeEnergyKcalToday, 600, 'active energy does not drop');
  assert.deepEqual(bodyOf(store).degraded, ['workouts']);
});

test('a weigh-in uploaded while the food read is failing shows, is confirmed, and calories do not fall to 0', async () => {
  const next = { value: null as unknown };
  const { h, store } = await held(next);
  next.value = answer({ calories: 0, weightKg: 79.4, degraded: ['food'] });
  await store.logMetric('weightKg', 79.4, D1);
  await store.sync();
  const state = store.getSnapshot();
  assert.equal(h.posts.length, 1);
  assert.deepEqual(state.operations, [], 'the weigh-in left the queue');
  assert.equal(state.error ?? null, null);
  assert.equal(state.bodyError ?? null, null);
  assert.equal(bodyOf(store).today.weightKg, 79.4, 'the weigh-in shows');
  assert.equal(bodyOf(store).latestWeightKg, 79.4);
  assert.equal(bodyOf(store).today.calories, 1800, 'today’s calories are the held ones, not 0');
  assert.equal(bodyOf(store).today.protein, 120);
});

test('a weigh-in uploaded while the weight history read is failing is not lost behind the held weight', async () => {
  const next = { value: null as unknown };
  const { store } = await held(next);
  // Latest weight, its trend and the weight behind the burn all come from the failed read.
  next.value = { ...answer({ weightKg: 79.4, energy: 100, degraded: ['weight history'] }), latestWeightKg: null, latestWeightDate: null, weightTrend: null };
  await store.logMetric('weightKg', 79.4, D1);
  await store.sync();
  assert.deepEqual(store.getSnapshot().operations, []);
  assert.equal(bodyOf(store).latestWeightKg, 79.4, 'the new weigh-in is the latest weight');
  assert.deepEqual(bodyOf(store).weightTrend, [{ date: D1, weightKg: 79.4 }]);
  assert.equal(bodyOf(store).activeEnergyKcalToday, 600);
});

test('steps logged while the activity read is failing are not replaced by the older held count', async () => {
  const next = { value: null as unknown };
  const { store } = await held(next, { steps: 5000 });
  // What the server answers once it has the entry: today 7,000, and the week up by the same 2,000.
  next.value = answer({ steps: 7000, weekSteps: 17000, energy: 100, degraded: ['activity'] });
  await store.logMetric('steps', 7000, D1);
  await store.sync();
  assert.deepEqual(store.getSnapshot().operations, []);
  assert.equal(bodyOf(store).today.steps, 7000, 'the logged count shows');
  assert.equal(bodyOf(store).activeEnergyKcalToday, 600);
  assert.equal(bodyOf(store).weekToDate.steps, 15000 + 2000, 'and the week counts it once');
});

test('water logged while the food read is failing is counted once', async () => {
  const next = { value: null as unknown };
  const { store } = await held(next);
  next.value = answer({ waterMl: 750, calories: 0, degraded: ['food'] });
  await store.addWater(250, D1);
  await store.sync();
  const shown = overlayBody(bodyOf(store) as never, store.getSnapshot().operations, D1) as unknown as Answer;
  assert.equal(shown.today.waterMl, 750);
  assert.equal(shown.today.calories, 1800);
});

test('two reads failing: the figures behind each hold, the rest is new', async () => {
  const next = { value: null as unknown };
  const { store } = await held(next);
  next.value = answer({ calories: 0, energy: 0, steps: 5500, weekCalories: 9100, degraded: ['food', 'workouts'] });
  await store.refresh(true);
  assert.equal(bodyOf(store).today.calories, 1800);
  assert.equal(bodyOf(store).activeEnergyKcalToday, 600);
  assert.equal(bodyOf(store).today.steps, 5500, 'steps are not behind either read');
  assert.equal(bodyOf(store).weekToDate.calories, 9000, 'without the day’s food the week can come back too high, so it holds');
});

test('each read holds only its own figures', async () => {
  const cases: [string, Over, (b: Answer) => void][] = [
    ['weekly food', { weekCalories: 0, calories: 2000 }, (b) => {
      assert.equal(b.weekToDate.calories, 9000);
      assert.equal(b.today.calories, 2000);
    }],
    ['meal estimates', { weekCalories: 0, calories: 0, energy: 50 }, (b) => {
      assert.equal(b.weekToDate.calories, 9000);
      assert.equal(b.today.calories, 1800);
      assert.equal(b.activeEnergyKcalToday, 50);
    }],
    ['heart rate', { energy: 10, calories: 2000 }, (b) => {
      assert.equal(b.activeEnergyKcalToday, 600);
      assert.equal(b.today.calories, 2000);
    }],
    ['movement', { energy: 10, steps: 5200 }, (b) => {
      assert.equal(b.activeEnergyKcalToday, 600);
      assert.equal(b.today.steps, 5200);
    }],
    ['activity', { steps: 4000, energy: 10, calories: 2000 }, (b) => {
      assert.equal(b.today.steps, 5000);
      assert.equal(b.recent[0].steps, 5000);
      assert.equal(b.weekToDate.steps, 15000);
      assert.equal(b.activeEnergyKcalToday, 600);
      assert.equal(b.today.calories, 2000);
    }],
    ['body fat', { corrected: null, energy: 50 }, (b) => {
      assert.equal(b.today.bodyFatCorrected, 21);
      assert.equal(b.recent[0].bodyFatCorrected, 21);
      assert.equal(b.activeEnergyKcalToday, 50);
    }],
  ];
  for (const [name, over, check] of cases) {
    const next = { value: null as unknown };
    const { store } = await held(next);
    next.value = answer({ ...over, degraded: [name] });
    await store.refresh(true);
    check(bodyOf(store));
  }
});

test('steps and the burn only grow: a newer answer that is higher shows, a lower one does not', async () => {
  // A walk since the good copy, with the treadmill read failing: the device count is already past it.
  for (const name of ['activity', 'heart rate', 'weight history', 'workouts', 'movement']) {
    const next = { value: null as unknown };
    const { store } = await held(next);
    next.value = answer({ steps: 8000, energy: 880, degraded: [name] });
    await store.refresh(true);
    assert.equal(bodyOf(store).activeEnergyKcalToday, 880, `${name}: a workout finished since the good copy shows`);
    if (name === 'activity') {
      assert.equal(bodyOf(store).today.steps, 8000, 'the newer, higher count shows');
      assert.equal(bodyOf(store).recent[0].steps, 8000);
      assert.equal(bodyOf(store).weekToDate.steps, 24000);
    }
    next.value = answer({ steps: 4000, energy: 100, degraded: [name] });
    await store.refresh(true);
    assert.equal(bodyOf(store).activeEnergyKcalToday, 600, `${name}: a burn that fell is the read that failed`);
    if (name === 'activity') {
      assert.equal(bodyOf(store).today.steps, 5000);
      assert.equal(bodyOf(store).weekToDate.steps, 15000);
    }
  }
});

test('calories and weight are never taken from the higher of the two', async () => {
  const next = { value: null as unknown };
  const { store } = await held(next);
  // Food read lost: the week comes back inflated and today higher than held (an estimate counted twice).
  next.value = answer({ calories: 2400, weekCalories: 9600, degraded: ['food'] });
  await store.refresh(true);
  assert.equal(bodyOf(store).today.calories, 1800);
  assert.equal(bodyOf(store).weekToDate.calories, 9000);
  next.value = answer({ weightKg: 95, degraded: ['weight history'] });
  await store.refresh(true);
  assert.equal(bodyOf(store).latestWeightKg, 80);
});

test('a held copy that cannot be read is dropped and the saved records still open', async () => {
  const next = { value: null as unknown };
  const { h, store } = await held(next);
  next.value = answer({ calories: 0, degraded: ['food'] });
  await store.refresh(true);
  assert.equal(bodyOf(store).today.calories, 1800);
  const [key, raw] = [...h.records.entries()].find(([, v]) => v.includes('"held"'))!;
  const saved = JSON.parse(raw);
  assert.ok(saved.held, 'the held copy is saved with the records');
  for (const broken of ['not a body', { today: 'nonsense' }]) {
    h.records.set(key, JSON.stringify({ ...saved, held: broken, heldAt: 'never' }));
    const reopened = h.open();
    await reopened.initialize();
    assert.equal(reopened.getSnapshot().ready, true);
    assert.equal(reopened.getSnapshot().held, null);
    assert.equal(bodyOf(reopened).today.calories, 1800, 'what was on screen is still there');
  }
});

test('the local day decides, not the clock in UTC: held at 23:50, marked at 00:10', async () => {
  const next = { value: answer() as unknown };
  const lateEvening = Date.parse('2026-12-10T13:50:00Z'); // 23:50 on the 10th in Brisbane
  const h = health(() => next.value, { start: lateEvening });
  const store = h.open();
  await store.refresh();
  h.advance(20 * 60_000); // 00:10 on the 11th
  next.value = answer({ calories: 0, energy: 0, degraded: ['food', 'workouts'] }, '2026-12-11');
  await store.refresh(true);
  assert.equal(bodyOf(store).today.calories, 0, 'yesterday’s food does not show on the new day');
  assert.equal(bodyOf(store).activeEnergyKcalToday, 0);
  // The other way round: UTC midnight falls inside one Brisbane day, and the hold stands across it.
  const next2 = { value: answer() as unknown };
  const h2 = health(() => next2.value, { start: Date.parse('2026-12-09T23:50:00Z') }); // 09:50 on the 10th
  const store2 = h2.open();
  await store2.refresh();
  h2.advance(20 * 60_000);
  next2.value = answer({ calories: 0, degraded: ['food'] });
  await store2.refresh(true);
  assert.equal(bodyOf(store2).today.calories, 1800);
});

test('a name the phone does not know: the whole held copy stands, with the person’s own change on it', async () => {
  const next = { value: null as unknown };
  const { store } = await held(next);
  next.value = answer({ calories: 2300, energy: 0, weightKg: 79.4, degraded: ['sleep debt'] });
  await store.logMetric('weightKg', 79.4, D1);
  await store.sync();
  assert.deepEqual(store.getSnapshot().operations, []);
  assert.equal(bodyOf(store).today.calories, 1800, 'held, as before');
  assert.equal(bodyOf(store).activeEnergyKcalToday, 600);
  assert.equal(bodyOf(store).today.weightKg, 79.4, 'the weigh-in is not lost with the answer that carried it');
  assert.equal(bodyOf(store).latestWeightKg, 79.4);
});

test('the hold ends after half an hour, on another day, and with the clock set back: the newer answer shows whole', async () => {
  for (const [advance, label] of [
    [HELD_COPY_MS + 60_000 - 6 * 60_000, 'late'],
    [15 * 3_600_000, 'next day'],
    [-60_000 - 6 * 60_000, 'clock back'],
  ] as const) {
    const next = { value: null as unknown };
    const { h, store } = await held(next);
    h.advance(advance);
    next.value = answer({ calories: 0, energy: 0, degraded: ['food', 'workouts'] });
    await store.refresh(true);
    assert.equal(bodyOf(store).today.calories, 0, label);
    assert.equal(bodyOf(store).activeEnergyKcalToday, 0, label);
    assert.deepEqual(bodyOf(store).degraded, ['food', 'workouts'], label);
  }
});

test('yesterday’s held figures never show on a new local day', async () => {
  const next = { value: null as unknown };
  const { h, store } = await held(next);
  h.advance(12 * 60_000 + 11 * 3_600_000); // 23:30 on D1... then past midnight
  next.value = answer({ calories: 0, energy: 0, degraded: ['food'] }, '2026-12-11');
  await store.refresh(true);
  assert.equal(bodyOf(store).today.calories, 0);
});

test('a good answer replaces everything at once, and a hold starts afresh from it', async () => {
  const next = { value: null as unknown };
  const { h, store } = await held(next);
  next.value = answer({ calories: 0, energy: 0, degraded: ['food', 'workouts'] });
  await store.refresh(true);
  assert.equal(bodyOf(store).today.calories, 1800);
  h.advance(31_000);
  next.value = answer({ calories: 2500, energy: 700 });
  await store.refresh(true);
  assert.equal(bodyOf(store).today.calories, 2500);
  assert.equal(bodyOf(store).activeEnergyKcalToday, 700);
  assert.equal(bodyOf(store).degraded, undefined);
  assert.equal(store.getSnapshot().held, null, 'nothing of the old hold is kept');
  h.advance(6 * 60_000);
  next.value = answer({ calories: 0, energy: 0, degraded: ['food'] });
  await store.refresh(true);
  assert.equal(bodyOf(store).today.calories, 2500, 'the new good copy is what is held');
  assert.equal(bodyOf(store).activeEnergyKcalToday, 0);
});

test('a marked first answer is shown as it is', async () => {
  const next = { value: answer({ calories: 0, energy: 0, degraded: ['food', 'workouts'] }) as unknown };
  const h = health(() => next.value);
  const store = h.open();
  await store.refresh();
  assert.equal(bodyOf(store).today.calories, 0);
  assert.equal(bodyOf(store).activeEnergyKcalToday, 0);
  assert.deepEqual(bodyOf(store).degraded, ['food', 'workouts']);
  assert.equal(store.getSnapshot().held, null);
});

test('a second account on the same phone never sees the first account’s held copy', async () => {
  const next = { value: null as unknown };
  const { h, store } = await held(next);
  next.value = answer({ calories: 0, degraded: ['food'] });
  await store.refresh(true);
  assert.equal(bodyOf(store).today.calories, 1800);
  // Each account has its own saved records; if the first one's were ever opened by the second, it
  // refuses them and shows nothing of them.
  const crossed = health(() => next.value, { userId: 'two', storage: h.records, start: noon + 7 * 60_000 }).open();
  await crossed.initialize();
  assert.equal(crossed.getSnapshot().body, null);
  assert.equal(crossed.getSnapshot().held, null);
  assert.equal(crossed.getSnapshot().ready, false);
  // And its own store, with its own records, has no good copy to hold: the marked answer shows as it is.
  const other = health(() => next.value, { userId: 'two', start: noon + 7 * 60_000 }).open();
  await other.refresh(true);
  assert.equal(bodyOf(other).today.calories, 0);
});

test('the held copy survives a restart and a restart does not trust the marked answer as fresh', async () => {
  const next = { value: null as unknown };
  const { h, store } = await held(next);
  next.value = answer({ calories: 2300, energy: 0, degraded: ['workouts'] });
  await store.refresh(true);
  const reopened = h.open();
  await reopened.initialize();
  assert.equal(bodyOf(reopened).today.calories, 2300);
  assert.equal(bodyOf(reopened).activeEnergyKcalToday, 600);
  const before = h.reads();
  await reopened.refresh();
  assert.equal(h.reads(), before + 1, 'read again at once');
  h.advance(31_000);
  next.value = answer({ calories: 2300, energy: 550, degraded: ['heart rate'] });
  await reopened.refresh(true);
  assert.equal(bodyOf(reopened).activeEnergyKcalToday, 600, 'still held against the good copy after the restart');
});

test('a marked answer is read again by the timer within the backoff, a good one is left alone', async () => {
  const next = { value: null as unknown };
  const { h, store } = await held(next);
  next.value = answer({ energy: 0, degraded: ['workouts'] });
  await store.refresh(true);
  const reads = h.reads();
  await store.retryMarked();
  assert.equal(h.reads(), reads, 'not inside the first 30 seconds');
  h.advance(31_000);
  await store.retryMarked();
  assert.equal(h.reads(), reads + 1, 'read again once the backoff allows');
  await store.retryMarked();
  assert.equal(h.reads(), reads + 1, 'and not again at once: the backoff doubles');
  next.value = answer({ energy: 650 });
  h.advance(61_000);
  await store.retryMarked();
  assert.equal(bodyOf(store).activeEnergyKcalToday, 650);
  assert.equal(bodyOf(store).degraded, undefined);
  const after = h.reads();
  h.advance(60_000);
  await store.retryMarked();
  assert.equal(h.reads(), after, 'a good answer costs the timer nothing');
});

// The route's names and this table must agree, or a new name quietly holds the whole copy.
test('every read the route can name is in the mapping', () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
  const route = read('../../app/api/body-metadata/route.ts');
  const service = read('../../lib/health/energy-balance-service.ts');
  // Since #4579 a route takes each read's name from the one table; resolve `READ.key` to its text.
  const table = new Map<string, string>();
  for (const m of read('../../packages/shared/src/health/read-names.ts').matchAll(/^\s{2}(\w+): ('[^']*'|"[^"]*"),/gm)) table.set(m[1], m[2].slice(1, -1));
  const named = (key: string) => {
    const name = table.get(key);
    assert.ok(name !== undefined, `READ.${key} is in the table`);
    return name;
  };
  const names = new Set<string>();
  for (const m of route.matchAll(/\bsoft\(\s*READ\.(\w+)/g)) names.add(named(m[1]));
  for (const m of route.matchAll(/\bfailed\.add\(\s*READ\.(\w+)\s*\)/g)) names.add(named(m[1]));
  // `meal estimates` is named by the shared estimate reads the route hands `failed.add` to.
  assert.match(route, /countedEstimatesForRange\([^)]*read => \{ failed\.add\(read\) \}/s);
  // Only the two estimate readers the route calls; the file's other readers serve other routes.
  const from = service.indexOf('export async function countedEstimatesFor(');
  const rangeAt = service.indexOf('export async function countedEstimatesForRange(');
  assert.ok(from >= 0 && rangeAt > from);
  const estimateReaders = service.slice(from, service.indexOf('\nexport ', rangeAt + 10));
  for (const m of estimateReaders.matchAll(/onReadFailure\?\.\(\s*READ\.(\w+)\s*\)/g)) names.add(named(m[1]));
  assert.ok(names.size >= 9, `found the route's names: ${[...names].join(', ')}`);
  assert.deepEqual([...names].filter((name) => !Object.hasOwn(READ_FIGURES, name)), []);
  assert.deepEqual(Object.keys(READ_FIGURES).filter((name) => !names.has(name)), [], 'and the table names nothing the route does not');
});
