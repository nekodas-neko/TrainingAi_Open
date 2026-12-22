// #4528. The second review of #4517 drove six kinds of entry through the real HealthStore by hand, over
// 126 scenarios. This is a compact version: every kind of entry (and all of them together) against a
// good, a marked, a marked-then-good, a failing-read and a failing-post server, with and without a held
// copy. Whatever the server does: no change id is accepted twice, nothing throws, and every queue is empty
// once the server can answer. Made-up numbers throughout.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HealthStore } from '../src/features/health/data/HealthStore.ts';

const D1 = '2026-12-10';
const noon = Date.parse('2026-12-10T02:00:00Z');
type Mode = 'good' | 'marked' | 'marked then good' | 'failing read' | 'failing post';
const MODES: Mode[] = ['good', 'marked', 'marked then good', 'failing read', 'failing post'];

const KINDS: Record<string, (store: HealthStore) => Promise<unknown>> = {
  'weigh-in': (s) => s.logMetric('weightKg', 79.4, D1),
  'body fat': (s) => s.logMetric('bodyFat', 19.5, D1),
  steps: (s) => s.logMetric('steps', 7000, D1),
  'water add': (s) => s.addWater(250, D1),
  'water add and undo': async (s) => {
    const id = await s.addWater(250, D1);
    await s.addWater(-250, D1, undefined, id);
  },
  'manual sleep': (s) => s.saveNight('2026-12-09T13:00:00Z', '2026-12-09T21:00:00Z', 'Australia/Brisbane'),
  'check-in': (s) =>
    s.saveCheckin(D1, {
      phase: 'morning',
      vsNormal: 'same',
      vsNormalTouched: true,
      sleepQualityFeel: 3,
      sleepQualityFeelTouched: false,
      soreMuscles: [],
    }),
};

function server() {
  const records = new Map<string, string>();
  const storage = {
    get: async (k: string) => records.get(k) ?? null,
    set: async (k: string, v: string) => void records.set(k, v),
    remove: async (k: string) => void records.delete(k),
  };
  const state = { mode: 'good' as Mode, bodyReads: 0, checkin: null as unknown };
  const accepted: string[] = [];
  const body = (marked: boolean) => ({
    today: { date: D1, steps: 5000, calories: marked ? 0 : 1800, weightKg: 80, waterMl: null },
    recent: [{ date: D1, steps: 5000, weightKg: 80 }],
    latestWeightKg: 80,
    latestWeightDate: D1,
    activeEnergyKcalToday: marked ? 0 : 600,
    ...(marked ? { degraded: ['food', 'workouts'] } : {}),
  });
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: 'Australia/Brisbane',
    get: async (path: string) => {
      if (state.mode === 'failing read') throw new Error('offline');
      if (path === '/api/body-metadata') {
        state.bodyReads++;
        return body(state.mode === 'marked' || (state.mode === 'marked then good' && state.bodyReads === 1));
      }
      if (path === '/api/day-checkin') return state.checkin;
      return [];
    },
    post: async (_path: string, request: unknown) => {
      if (state.mode === 'failing post') throw new Error('offline');
      for (const m of (request as { mutations: { id: string; domain: string; payload: unknown }[] }).mutations) {
        accepted.push(m.id);
        if (m.domain === 'day_checkins') state.checkin = m.payload;
      }
      return { processed: 1, errors: [] };
    },
  };
  let n = 1;
  let clock = noon;
  const open = () =>
    new HealthStore(storage, connection, () => `20000000-0000-4000-8000-${String(n++).padStart(12, '0')}`, () => {}, () => clock);
  return { state, accepted, open, advance: (ms: number) => (clock += ms) };
}

const kindNames = Object.keys(KINDS);
let scenarios = 0;
for (const entries of [...kindNames.map((name) => [name]), kindNames]) {
  for (const mode of MODES) {
    for (const withHeldCopy of [false, true]) {
      const label = `${entries.length > 1 ? 'every kind together' : entries[0]} · ${mode} · ${withHeldCopy ? 'with' : 'without'} a held copy`;
      test(`queue: ${label}`, async () => {
        scenarios++;
        const s = server();
        const store = s.open();
        await store.initialize();
        if (withHeldCopy) {
          await store.refresh();
          s.advance(6 * 60_000);
        }
        s.state.mode = mode;
        s.state.bodyReads = 0;
        for (const name of entries) await KINDS[name](store);
        // Nothing throws, whatever the server does.
        await store.sync();
        await store.refresh(true);
        if (mode === 'failing read' || mode === 'failing post') {
          s.state.mode = 'good';
          s.advance(10 * 60_000);
        }
        for (let attempt = 0; attempt < 4 && store.getSnapshot().operations.length; attempt++) await store.sync();
        const state = store.getSnapshot();
        assert.deepEqual(state.operations, [], 'the queue is empty');
        assert.equal(state.error ?? null, null);
        const queued = s.accepted.length;
        assert.equal(new Set(s.accepted).size, queued, 'no change id was accepted twice');
        // Entries that wrote more than one change (an add and its undo) are all there, once each.
        assert.equal(queued, entries.includes('water add and undo') ? entries.length + 1 : entries.length);
        // A still-marked server never blocked an upload; once it answers whole, the figures are whole.
        s.state.mode = 'good';
        s.advance(31_000);
        await store.refresh(true);
        assert.equal(store.getSnapshot().body?.degraded, undefined);
        assert.equal(store.getSnapshot().body?.today?.calories, 1800);
      });
    }
  }
}

test('the queue matrix ran every scenario', () => {
  assert.equal(scenarios, (kindNames.length + 1) * MODES.length * 2);
});
