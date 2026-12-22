import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, mock, test } from 'node:test';
import { ApiError } from '../src/features/account/api/client.ts';
import { pacedSync, uploadPacer } from '../src/core/sync/UploadPacer.ts';
import { pacedUploads, scalePacer, strapPacer } from '../src/features/devices/upload-pacing.ts';
import { HrOutbox } from '../src/features/devices/strap/HrOutbox.ts';
import { StrapSession } from '../src/features/devices/strap/StrapSession.ts';
import { ScaleOutbox, type ScaleReading } from '../src/features/devices/scale/ScaleOutbox.ts';

// #4478: the strap and scale queues back off like the others while their route fails, and lose,
// double and reorder nothing. Real outboxes, the real strap session and pacers, a fake clock and a
// made-up outage; made-up figures.
const START = Date.parse('2026-10-10T02:00:00Z');
const settle = async () => {
  for (let i = 0; i < 30; i++) await new Promise((resolve) => setImmediate(resolve));
};
const clock = () => mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: START });
afterEach(() => {
  strapPacer.reset();
  scalePacer.reset();
  mock.timers.reset();
});
/** Steps the clock a second at a time, so each timer runs and its upload settles. */
async function pass(seconds: number, each?: (second: number) => void) {
  for (let s = 1; s <= seconds; s++) {
    mock.timers.tick(1000);
    each?.(s);
    await settle();
  }
}
function memory() {
  const values = new Map<string, string>();
  return {
    get: async (key: string) => values.get(key) ?? null,
    set: async (key: string, value: string) => void values.set(key, value),
    remove: async (key: string) => void values.delete(key),
  };
}
/** A route that can be taken down, keeping every body it accepted. */
function route() {
  const state = { down: null as ApiError | null, attempts: 0, accepted: [] as unknown[] };
  const connection = {
    origin: 'https://example.test',
    userId: 'u1',
    post: async (_path: string, body: unknown) => {
      state.attempts++;
      if (state.down) throw state.down;
      state.accepted.push(body);
      return { status: 'confirmed' };
    },
  };
  return { state, connection };
}

function strap(connection: ReturnType<typeof route>['connection']) {
  const session = new StrapSession({
    ble: { available: false } as never,
    storage: memory(),
    uploadWaiting: () => strapPacer.waiting('strap'),
  });
  const outbox = new HrOutbox(memory(), pacedUploads(connection, 'strap', strapPacer));
  session.setOutbox(outbox);
  // As StrapProvider wires its 60 s timer.
  const pace = pacedSync(() => session.sync(), 'strap', () => true, strapPacer);
  const timer = setInterval(() => pace.automatic(), 60_000);
  let at = 0;
  /** What a recording does every ten seconds: ten samples, then the session's own flush. */
  const flush = () => {
    const inner = session as unknown as { buffer: object[]; flush(): void };
    for (let i = 0; i < 10; i++) inner.buffer.push({ at: ++at, bpm: 100, rr: [] });
    inner.flush();
  };
  const stop = () => {
    clearInterval(timer);
    pace.remove();
  };
  return { outbox, session, flush, stop, made: () => at };
}
const sentAt = (bodies: unknown[]) => bodies.flatMap((b) => (b as { samples: { at: number }[] }).samples.map((s) => s.at));

test('a healthy route: every flush of a live strap session uploads at once, as before', async () => {
  clock();
  const { state, connection } = route();
  const s = strap(connection);
  await settle();
  await pass(300, (second) => second % 10 === 0 && s.flush());
  assert.equal(state.attempts, 30);
  assert.equal(s.outbox.pending(), 0);
  s.stop();
});

test('ten minutes of outage: the strap is tried on the paced schedule, then delivers each sample once, in order', async () => {
  clock();
  const { state, connection } = route();
  state.down = new ApiError(503);
  const s = strap(connection);
  await settle();
  await pass(600, (second) => second % 10 === 0 && s.flush());
  // 30 s, 60 s, 2 min, 4 min, then 5 min apart: without pacing this is one attempt per flush, about 70.
  assert.ok(state.attempts <= 7, `${state.attempts} attempts`);
  assert.ok(state.attempts >= 3, `${state.attempts} attempts`);
  assert.equal(s.outbox.pending(), s.made());
  state.down = null;
  await pass(400);
  assert.equal(s.outbox.pending(), 0);
  assert.deepEqual(sentAt(state.accepted), Array.from({ length: s.made() }, (_, i) => i + 1));
  s.stop();
});

test("a 429 holds the strap for the server's Retry-After, and Sync now is never held", async () => {
  clock();
  const { state, connection } = route();
  state.down = new ApiError(429);
  state.down.retryAfterMs = 120_000;
  const s = strap(connection);
  await settle();
  s.flush();
  await settle();
  assert.equal(state.attempts, 1);
  await pass(110, (second) => second % 10 === 0 && s.flush());
  assert.equal(state.attempts, 1);
  state.down = null;
  s.session.sync(); // the person's own action
  await settle();
  assert.equal(s.outbox.pending(), 0);
  s.stop();
});

const reading = (n: number): ScaleReading => ({
  rawHex: `0${n}`,
  weightKg: 50 + n,
  impedanceOhmsA: 500,
  impedanceOhmsB: 500,
  measuredAt: new Date(START + n * 1000).toISOString(),
});

test('ten minutes of outage: the scale is tried on the paced schedule, then files each weigh-in once, in order', async () => {
  clock();
  const { state, connection } = route();
  state.down = new ApiError(503);
  const outbox = new ScaleOutbox(memory(), pacedUploads(connection, 'scale', scalePacer));
  const pace = pacedSync(() => void outbox.sync(), 'scale', () => true, scalePacer);
  const timer = setInterval(() => pace.automatic(), 60_000);
  await outbox.append(reading(1));
  await outbox.append(reading(2));
  await pass(600);
  assert.ok(state.attempts <= 6 && state.attempts >= 3, `${state.attempts} attempts`);
  assert.equal(outbox.pending(), 2);
  // Neither the strap's queue nor the push queues are held by the scale's failures.
  assert.equal(strapPacer.waiting('strap'), false);
  assert.equal(uploadPacer.waiting('scale'), false);
  state.down = null;
  await pass(400);
  assert.deepEqual((state.accepted as ScaleReading[]).map((r) => r.weightKg), [51, 52]);
  assert.equal(outbox.pending(), 0);
  clearInterval(timer);
  pace.remove();
});

test('the next account starts afresh, and a late answer for the last one says nothing', async () => {
  clock();
  let fail: (error: Error) => void = () => {};
  const slow = {
    origin: 'https://example.test',
    userId: 'u1',
    post: () => new Promise((_resolve, reject) => (fail = reject)),
  };
  const old = pacedUploads(slow, 'strap', strapPacer);
  const late = old.post('/api/hr-ingest', {}).catch(() => {});
  pacedUploads({ ...slow, userId: 'u2' }, 'strap', strapPacer);
  fail(new ApiError(503));
  await late;
  assert.equal(strapPacer.waiting('strap'), false);
});

test('the two providers upload through their pacer and run their own syncs by it', () => {
  for (const [file, queue] of [['strap/StrapProvider.tsx', 'strap'], ['scale/ScaleProvider.tsx', 'scale']] as const) {
    const source = readFileSync(new URL(`../src/features/devices/${file}`, import.meta.url), 'utf8');
    assert.match(source, new RegExp(`pacedUploads\\(connection, '${queue}', ${queue}Pacer\\)`), file);
    assert.match(source, /pace\.automatic\(\)/, file);
    assert.match(source, /pace\.resume\(\)/, file);
    assert.match(source, /pace\.remove\(\)/, file);
  }
  const strapSource = readFileSync(new URL('../src/features/devices/strap/StrapProvider.tsx', import.meta.url), 'utf8');
  assert.match(strapSource, /uploadWaiting: \(\) => strapPacer\.waiting\('strap'\)/);
});
