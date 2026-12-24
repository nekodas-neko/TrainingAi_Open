import { activityHoldWanted, holdStrapForActivity } from '../src/features/devices/strap/activity-hold.ts';
import {
  isActivityServiceRunning,
  runActivityService,
} from '../src/features/activities/data/background-recording.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseHeartRateMeasurement,
  parseBatteryLevel,
} from '@trainingai/shared/devices/heart-rate-measurement';
import { decodeBase64 } from '../src/integrations/ble/base64.ts';
import {
  RECONNECT_DELAYS_MS,
  initialLink,
  linkStep,
  type LinkEvent,
  type LinkState,
} from '../src/features/devices/strap/reconnect.ts';
import {
  HrOutbox,
  MAX_SAVED_SAMPLES,
  UPLOAD_BATCH,
  type StrapSample,
} from '../src/features/devices/strap/HrOutbox.ts';
import { liveBpmWaitingText, noStrapHint, strapLinkLabel } from '../src/features/devices/strap/labels.ts';
import { StrapSession } from '../src/features/devices/strap/StrapSession.ts';
import { ApiError } from '../src/features/account/api/client.ts';
import { errorReporter } from '../src/core/reporting/index.ts';
import { refusedSamplesNote } from '../src/features/settings/data/device-uploads.ts';
import type {
  BleAdapter,
  BlePermission,
  BleRadio,
  StrapLink,
} from '../src/integrations/ble/types.ts';
import type { ScopedStorage } from '../src/core/storage/LocalStorage.ts';

const bytes = (...b: number[]) => new Uint8Array(b);

test('the strap decoders read the standard byte layouts', () => {
  // Flags 0x16: RR present, contact supported and detected. 8-bit HR 142, RR 431 and 437 in
  // 1/1024 s → 421 and 427 ms.
  assert.deepEqual(parseHeartRateMeasurement(bytes(0x16, 142, 0xaf, 0x01, 0xb5, 0x01)), {
    bpm: 142,
    rr: [421, 427],
    contact: true,
  });
  // Flags 0x01: uint16 HR, 0x00B4 = 180.
  assert.deepEqual(parseHeartRateMeasurement(bytes(0x01, 0xb4, 0x00)), {
    bpm: 180,
    rr: [],
    contact: null,
  });
  // Contact supported, not detected.
  assert.equal(parseHeartRateMeasurement(bytes(0x04, 70))?.contact, false);
  // Energy expended (bit 3) is skipped before the RR list: RR 1024 → 1000 ms.
  assert.deepEqual(parseHeartRateMeasurement(bytes(0x18, 60, 0x34, 0x12, 0x00, 0x04))?.rr, [1000]);
  assert.equal(parseHeartRateMeasurement(bytes(0x01, 0xb4)), null);
  assert.equal(parseHeartRateMeasurement(bytes()), null);
  assert.equal(parseBatteryLevel(bytes(34)), 34);
  assert.equal(parseBatteryLevel(bytes(200)), null);
  assert.equal(parseBatteryLevel(bytes()), null);
});

test('characteristic values decode from base64 without throwing', () => {
  assert.deepEqual(decodeBase64('FowBrwG1AQ=='), bytes(0x16, 0x8c, 0x01, 0xaf, 0x01, 0xb5, 0x01));
  assert.deepEqual(decodeBase64('Ig=='), bytes(34));
  assert.deepEqual(decodeBase64('AAEC'), bytes(0, 1, 2));
  assert.equal(decodeBase64(null), null);
  assert.equal(decodeBase64('!!!!'), null);
  assert.equal(decodeBase64('A'), null);
});

function run(events: LinkEvent[], from: LinkState = initialLink) {
  let state = from;
  const effects = [];
  for (const event of events) {
    const next = linkStep(state, event);
    state = next.state;
    effects.push(next.effect);
  }
  return { state, effects };
}

test('the link connects when wanted and backs off after each failure', () => {
  const { state, effects } = run([
    { type: 'want' },
    { type: 'lost' },
    { type: 'timer' },
    { type: 'lost' },
    { type: 'timer' },
    { type: 'lost' },
    { type: 'timer' },
    { type: 'lost' },
    { type: 'timer' },
    { type: 'lost' },
  ]);
  assert.deepEqual(effects, [
    { type: 'connect' },
    { type: 'wait', ms: 2_000 },
    { type: 'connect' },
    { type: 'wait', ms: 5_000 },
    { type: 'connect' },
    { type: 'wait', ms: 10_000 },
    { type: 'connect' },
    { type: 'wait', ms: 30_000 },
    { type: 'connect' },
    // It never gives up while a workout wants it; it stays on the last step.
    { type: 'wait', ms: RECONNECT_DELAYS_MS.at(-1) },
  ]);
  assert.equal(state.phase, 'waiting');
});

test('a dropout mid-workout reconnects, and a good connection resets the ladder', () => {
  const { state, effects } = run([
    { type: 'want' },
    { type: 'connected' },
    { type: 'lost' },
    { type: 'timer' },
    { type: 'connected' },
    { type: 'lost' },
  ]);
  assert.deepEqual(
    effects.map((x) => x.type),
    ['connect', 'none', 'wait', 'connect', 'none', 'wait'],
  );
  assert.deepEqual(effects.at(-1), { type: 'wait', ms: 2_000 });
  assert.equal(state.attempt, 1);
});

test('the link lets go when nothing wants it', () => {
  const connected = run([{ type: 'want' }, { type: 'connected' }]).state;
  assert.deepEqual(run([{ type: 'unwant' }], connected).effects, [{ type: 'disconnect' }]);
  const waiting = run([{ type: 'want' }, { type: 'lost' }]).state;
  const stopped = run([{ type: 'unwant' }, { type: 'timer' }], waiting);
  assert.deepEqual(stopped.effects, [{ type: 'none' }, { type: 'none' }]);
  assert.equal(stopped.state.phase, 'idle');
  // A connect that lands after the workout ended is closed straight away.
  const late = run([{ type: 'want' }, { type: 'unwant' }, { type: 'connected' }]);
  assert.deepEqual(late.effects.at(-1), { type: 'disconnect' });
  assert.equal(late.state.phase, 'idle');
});

test('Bluetooth off pauses retries until it is back on', () => {
  const off = run([
    { type: 'want' },
    { type: 'connected' },
    { type: 'radio', on: false },
    { type: 'lost' },
  ]);
  assert.equal(off.state.phase, 'radioOff');
  assert.deepEqual(off.effects.slice(2), [{ type: 'none' }, { type: 'none' }]);
  const back = run([{ type: 'radio', on: true }], off.state);
  assert.deepEqual(back.effects, [{ type: 'connect' }]);
  assert.equal(back.state.attempt, 0);
  const wantedWhileOff = run([{ type: 'radio', on: false }, { type: 'want' }]);
  assert.equal(wantedWhileOff.state.phase, 'radioOff');
  assert.deepEqual(wantedWhileOff.effects, [{ type: 'none' }, { type: 'none' }]);
});

test('retry skips the wait but never doubles a live attempt', () => {
  const waiting = run([
    { type: 'want' },
    { type: 'lost' },
    { type: 'timer' },
    { type: 'lost' },
  ]).state;
  const retried = run([{ type: 'retry' }], waiting);
  assert.deepEqual(retried.effects, [{ type: 'connect' }]);
  assert.equal(retried.state.attempt, 0);
  const connecting = run([{ type: 'want' }]).state;
  assert.deepEqual(run([{ type: 'retry' }], connecting).effects, [{ type: 'none' }]);
});

function memoryStorage(
  seed: Record<string, string> = {},
): ScopedStorage & { values: Map<string, string> } {
  const values = new Map(Object.entries(seed));
  return {
    values,
    get: async (key) => values.get(key) ?? null,
    set: async (key, value) => {
      values.set(key, value);
    },
    remove: async (key) => {
      values.delete(key);
    },
  };
}
const samples = (count: number, from = 1_000): StrapSample[] =>
  Array.from({ length: count }, (_, i) => ({
    at: from + i * 1000,
    bpm: 120 + (i % 10),
    rr: [500],
  }));

test('strap samples are saved on the phone before they are uploaded', async () => {
  const storage = memoryStorage();
  const posts: unknown[] = [];
  let online = false;
  let uploaded = 0;
  const outbox = new HrOutbox(
    storage,
    {
      origin: 'https://example.test',
      userId: 'u1',
      post: async (path, body) => {
        if (!online) throw new Error('offline');
        posts.push({ path, body });
        return { ok: true };
      },
    },
    () => uploaded++,
  );
  await outbox.append(samples(3));
  await outbox.sync();
  assert.equal(outbox.pending(), 3);
  assert.equal(JSON.parse(storage.values.get('strap-hr-outbox.v1')!).samples.length, 3);
  assert.equal(uploaded, 0);

  online = true;
  await outbox.append(samples(UPLOAD_BATCH, 10_000_000));
  await outbox.sync();
  assert.equal(outbox.pending(), 0);
  assert.equal(JSON.parse(storage.values.get('strap-hr-outbox.v1')!).samples.length, 0);
  assert.deepEqual(
    posts.map((x) => (x as { path: string; body: { samples: unknown[] } }).body.samples.length),
    [UPLOAD_BATCH, 3],
  );
  assert.equal((posts[0] as { path: string }).path, '/api/hr-ingest');
  assert.equal(uploaded, 1);
});

test('the outbox survives a restart, keeps to its own account and keeps unacceptable batches aside', async () => {
  const storage = memoryStorage();
  const account = { origin: 'https://example.test', userId: 'u1' };
  await new HrOutbox(storage, {
    ...account,
    post: async () => Promise.reject(new Error('offline')),
  }).append(samples(2));
  const failures = [new ApiError(429), new ApiError(400, undefined, undefined, undefined, true)];
  const reopened = new HrOutbox(storage, {
    ...account,
    post: async () => {
      throw failures.shift()!;
    },
  });
  await reopened.sync();
  assert.equal(reopened.pending(), 2, 'a rate limit keeps the batch');
  await reopened.sync();
  // A malformed batch is counted and kept (#4719); it is set aside after repeated refusals.
  assert.equal(reopened.pending(), 2);
  assert.equal(reopened.refusedSamples(), 0);

  await new HrOutbox(storage, {
    ...account,
    post: async () => Promise.reject(new Error('x')),
  }).append(samples(1));
  const other = new HrOutbox(storage, {
    origin: account.origin,
    userId: 'u2',
    post: async () => ({}),
  });
  await other.sync();
  assert.equal(other.pending(), 0);
});

test('a batch the server refuses for good is kept and counted, a retryable one is not (#4350, #4719)', async () => {
  const failures = [
    new ApiError(400, undefined, undefined, undefined, true),
    new ApiError(413, undefined, undefined, undefined, true),
  ];
  const outbox = new HrOutbox(memoryStorage(), {
    origin: 'https://example.test',
    userId: 'u1',
    post: async () => {
      if (failures.length) throw failures.shift()!;
      return {};
    },
  });
  await outbox.append(samples(UPLOAD_BATCH + 7));
  await outbox.sync();
  assert.equal(outbox.pending(), UPLOAD_BATCH + 7);
  assert.equal(outbox.refusedSamples(), 0);
  const retry = new HrOutbox(memoryStorage(), {
    origin: 'https://example.test',
    userId: 'u1',
    post: async () => Promise.reject(new ApiError(429)),
  });
  await retry.append(samples(4));
  await retry.sync();
  assert.equal(retry.pending(), 4);
  assert.equal(retry.refusedSamples(), 0);
});

test('a save that fails after a refusal is reported, not swallowed (#4350)', async () => {
  const reported: unknown[] = [];
  const original = errorReporter.report.bind(errorReporter);
  errorReporter.report = (error) => void reported.push(error);
  try {
    const storage = memoryStorage();
    const outbox = new HrOutbox(storage, {
      origin: 'https://example.test',
      userId: 'u1',
      post: async () => Promise.reject(new ApiError(400, undefined, undefined, undefined, true)),
    });
    await outbox.append(samples(3));
    storage.set = async () => {
      throw new Error('disk full');
    };
    await outbox.sync();
    assert.equal(reported.length, 1);
    assert.match(String(reported[0]), /disk full/);
  } finally {
    errorReporter.report = original;
  }
});

test('the strap session publishes the refused count and Data & Sync words it', async () => {
  const clock = fakeTimers();
  const session = new StrapSession({
    ble: fakeBle().adapter,
    storage: memoryStorage(),
    now: clock.now,
    timers: clock.timers,
  });
  let at = 1_000_000;
  const outbox = new HrOutbox(
    memoryStorage(),
    {
      origin: 'https://example.test',
      userId: 'u1',
      post: async () => Promise.reject(new ApiError(400, undefined, undefined, undefined, true)),
    },
    undefined,
    { now: () => (at += 3 * 60 * 60_000) },
  );
  await outbox.append(samples(3));
  session.setOutbox(outbox);
  await settle();
  // Set aside after repeated refusals, listed for Sync health; a Discard counts as dropped.
  for (let i = 0; i < 5; i++) {
    session.sync();
    await settle();
  }
  assert.equal(session.getSnapshot().setAside, 1);
  await session.discardRejected(session.failed()[0].id);
  assert.equal(session.getSnapshot().setAside, 0);
  assert.equal(session.getSnapshot().refused, 3);
  session.setOutbox(null);
  assert.equal(session.getSnapshot().refused, 0);
  assert.equal(refusedSamplesNote(0), null);
  assert.equal(
    refusedSamplesNote(1),
    "1 heart-rate sample from your strap couldn't be uploaded and was dropped.",
  );
  assert.match(refusedSamplesNote(3)!, /^3 heart-rate samples from your strap/);
});

test('a 400 that is not our JSON error (a proxy page) keeps the batch for retry', async () => {
  const storage = memoryStorage();
  let html = true;
  const outbox = new HrOutbox(storage, {
    origin: 'https://example.test',
    userId: 'u1',
    post: async () => {
      if (html) throw new ApiError(400);
      return {};
    },
  });
  await outbox.append(samples(2));
  await outbox.sync();
  assert.equal(outbox.pending(), 2);
  html = false;
  await outbox.sync();
  assert.equal(outbox.pending(), 0);
});

test('the outbox caps what it keeps through a long outage', async () => {
  const outbox = new HrOutbox(memoryStorage(), {
    origin: 'https://example.test',
    userId: 'u1',
    post: async () => Promise.reject(new Error('offline')),
  });
  await outbox.append(samples(MAX_SAVED_SAMPLES));
  await outbox.append(samples(5, 99_000_000));
  assert.equal(outbox.pending(), MAX_SAVED_SAMPLES);
});

function fakeTimers() {
  let now = 0;
  let id = 0;
  const pending = new Map<number, { at: number; run: () => void }>();
  return {
    now: () => now,
    timers: {
      set: (run: () => void, ms: number) => {
        pending.set(++id, { at: now + ms, run });
        return id;
      },
      clear: (handle: unknown) => {
        pending.delete(handle as number);
      },
    },
    async advance(ms: number) {
      const end = now + ms;
      for (;;) {
        const due = [...pending.entries()]
          .filter(([, x]) => x.at <= end)
          .sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        pending.delete(due[0]);
        now = due[1].at;
        due[1].run();
        await settle();
      }
      now = end;
      await settle();
    },
  };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));

type FakeOptions = {
  battery?: number;
  firmware?: string;
  permission?: BlePermission;
  /** False: the strap has no PMD service, so the accelerometer cannot start. */
  noPmd?: boolean;
};
function fakeBle(options: FakeOptions = {}) {
  let permission: BlePermission = options.permission ?? 'granted';
  let hrFailed: (() => void) | null = null;
  let accel: ((frame: Uint8Array) => void) | null = null;
  let accelFailed: (() => void) | null = null;
  let radioListener: ((radio: BleRadio) => void) | null = null;
  const log: string[] = [];
  let fail = 0;
  let drop: (() => void) | null = null;
  let hr: ((value: Uint8Array) => void) | null = null;
  const adapter: BleAdapter = {
    available: true,
    radio: async () => 'on',
    onRadioChange: (listener) => {
      radioListener = listener;
      return () => {};
    },
    permission: async () => permission,
    scan: (onFound) => {
      onFound({ id: 'AA:BB', name: 'Polar H10 1234ABCD', rssi: -60 });
      return () => log.push('scan stopped');
    },
    connect: async (id, onDisconnected) => {
      log.push(`connect ${id}`);
      if (fail > 0) {
        fail--;
        throw new Error('unreachable');
      }
      drop = onDisconnected;
      const link: StrapLink = {
        onHeartRate: (listener, onFailed) => {
          hr = listener;
          hrFailed = onFailed;
          return () => {
            hr = null;
          };
        },
        readBattery: async () => (options.battery === undefined ? null : bytes(options.battery)),
        readFirmware: async () =>
          options.firmware === undefined
            ? null
            : new Uint8Array([...options.firmware].map((c) => c.charCodeAt(0)).concat([0, 0])),
        startAccelerometer: async (listener, onFailed) => {
          if (options.noPmd) throw new Error('no PMD service');
          log.push('acc start');
          accel = listener;
          accelFailed = onFailed;
          return () => {
            log.push('acc stop');
            accel = null;
          };
        },
        disconnect: async () => {
          log.push('disconnect');
        },
      };
      return link;
    },
    connectScale: async () => {
      throw new Error('not a scale');
    },
  };
  return {
    adapter,
    log,
    failNext: (count: number) => {
      fail = count;
    },
    drop: () => drop?.(),
    beat: (value: Uint8Array) => hr?.(value),
    radio: (radio: BleRadio) => radioListener?.(radio),
    grant: (next: BlePermission) => {
      permission = next;
    },
    failNotifications: () => hrFailed?.(),
    accelFrame: (frame: Uint8Array) => accel?.(frame),
    failAccelerometer: () => accelFailed?.(),
  };
}

async function pairedSession(
  options: FakeOptions & { alerted?: boolean; noOutbox?: boolean } = {},
) {
  const clock = fakeTimers();
  const ble = fakeBle(options);
  const storage = memoryStorage({
    'paired-hr-strap.v1': JSON.stringify({ id: 'AA:BB', name: 'Polar H10 1234ABCD' }),
    ...(options.alerted ? { 'strap-battery-alert.v1': 'fired' } : {}),
  });
  const alerts: number[] = [];
  const posts: StrapSample[][] = [];
  const session = new StrapSession({
    ble: ble.adapter,
    storage,
    now: clock.now,
    timers: clock.timers,
    notifyLowBattery: async (percent) => {
      alerts.push(percent);
    },
  });
  const outbox = (userId = 'u1') =>
    new HrOutbox(memoryStorage(), {
      origin: 'https://example.test',
      userId,
      post: async (_path, body) => {
        posts.push((body as { samples: StrapSample[] }).samples);
        return { ok: true };
      },
    });
  if (!options.noOutbox) session.setOutbox(outbox());
  await session.initialize();
  return { session, ble, clock, storage, alerts, posts, outbox };
}

test('a workout connects the paired strap, shows live bpm and uploads what it records', async () => {
  const { session, ble, clock, posts } = await pairedSession();
  assert.equal(session.getSnapshot().link, 'idle');
  session.hold('workout', true);
  await settle();
  assert.equal(session.getSnapshot().link, 'connected');
  ble.beat(bytes(0x16, 128, 0x00, 0x02));
  assert.equal(session.getSnapshot().bpm, 128);
  await clock.advance(10_000);
  assert.deepEqual(posts, [[{ at: 0, bpm: 128, rr: [500] }]]);
  session.hold('workout', false);
  await settle();
  assert.equal(session.getSnapshot().link, 'idle');
  assert.ok(ble.log.includes('disconnect'));
});

test('an activity connects the strap, records its readings and releases at the end (#3527)', async () => {
  const { session, ble, clock, posts } = await pairedSession();
  session.hold('activity', true);
  await settle();
  assert.equal(session.getSnapshot().link, 'connected');
  assert.equal(session.getSnapshot().recording, true);
  ble.beat(bytes(0x16, 101, 0x00, 0x02));
  assert.equal(session.getSnapshot().bpm, 101);
  await clock.advance(10_000);
  assert.deepEqual(posts, [[{ at: 0, bpm: 101, rr: [500] }]]);
  // Readings between the last flush and the end are saved when the activity ends.
  ble.beat(bytes(0x06, 104));
  session.hold('activity', false);
  await settle();
  assert.equal(session.getSnapshot().recording, false);
  assert.equal(session.getSnapshot().link, 'idle');
  assert.ok(ble.log.includes('disconnect'));
  assert.deepEqual(
    posts.map((batch) => batch.map((x) => x.bpm)),
    [[101], [104]],
  );
});

test('a workout and an activity share one recording; the link stays until both end', async () => {
  const { session, ble, clock } = await pairedSession();
  session.hold('workout', true);
  await settle();
  ble.beat(bytes(0x06, 90));
  session.hold('activity', true);
  // The workout's trace is not cleared by an activity starting inside it.
  assert.equal(session.getSnapshot().trace.length, 1);
  session.hold('workout', false);
  assert.equal(session.getSnapshot().recording, true);
  assert.equal(session.getSnapshot().link, 'connected');
  session.hold('activity', false);
  await settle();
  assert.equal(session.getSnapshot().recording, false);
  assert.equal(session.getSnapshot().link, 'idle');
  await clock.advance(1);
});

test('the Devices screen holds the link without recording', async () => {
  const { session, ble, clock, posts } = await pairedSession();
  session.hold('settings', true);
  await settle();
  ble.beat(bytes(0x06, 70));
  await clock.advance(20_000);
  assert.equal(session.getSnapshot().bpm, 70);
  assert.deepEqual(posts, []);
});

test('a strap that drops mid-workout reconnects on its own', async () => {
  const { session, ble, clock } = await pairedSession();
  session.hold('workout', true);
  await settle();
  ble.failNext(2);
  ble.drop();
  assert.equal(session.getSnapshot().link, 'waiting');
  await clock.advance(2_000);
  assert.equal(session.getSnapshot().link, 'waiting');
  await clock.advance(5_000);
  assert.equal(session.getSnapshot().link, 'waiting');
  await clock.advance(10_000);
  assert.equal(session.getSnapshot().link, 'connected');
  assert.equal(ble.log.filter((x) => x.startsWith('connect')).length, 4);
});

test('off the chest the strap is shown as not worn and nothing is recorded', async () => {
  const { session, ble, clock, posts } = await pairedSession();
  session.hold('workout', true);
  await settle();
  ble.beat(bytes(0x04, 40));
  assert.equal(session.getSnapshot().worn, true, 'inside the grace period');
  await clock.advance(16_000);
  ble.beat(bytes(0x04, 40));
  assert.equal(session.getSnapshot().worn, false);
  await clock.advance(10_000);
  assert.deepEqual(
    posts.flat().map((x) => x.at),
    [0],
  );
  ble.beat(bytes(0x06, 90));
  assert.equal(session.getSnapshot().worn, true);
});

test('a low strap battery alerts once per episode', async () => {
  const low = await pairedSession({ battery: 30 });
  low.session.hold('workout', true);
  await low.clock.advance(1);
  assert.deepEqual(low.alerts, [30]);
  assert.equal(low.session.getSnapshot().paired?.battery, 30);
  assert.equal(low.storage.values.get('strap-battery-alert.v1'), 'fired');
  await low.clock.advance(10 * 60_000);
  assert.deepEqual(low.alerts, [30], 'the next poll stays quiet');

  const already = await pairedSession({ battery: 30, alerted: true });
  already.session.hold('workout', true);
  await already.clock.advance(1);
  assert.deepEqual(already.alerts, [], 'an episode that alerted before a restart stays quiet');

  const fine = await pairedSession({ battery: 80, alerted: true });
  fine.session.hold('workout', true);
  await fine.clock.advance(1);
  assert.equal(fine.storage.values.get('strap-battery-alert.v1'), 'armed');
});

test('pairing scans for straps, and forgetting lets go of the link', async () => {
  const clock = fakeTimers();
  const ble = fakeBle();
  const storage = memoryStorage();
  const session = new StrapSession({
    ble: ble.adapter,
    storage,
    now: clock.now,
    timers: clock.timers,
  });
  await session.initialize();
  session.hold('settings', true);
  await session.scan();
  assert.equal(session.getSnapshot().found[0].name, 'Polar H10 1234ABCD');
  await session.pair(session.getSnapshot().found[0]);
  await settle();
  assert.ok(ble.log.includes('scan stopped'));
  assert.equal(session.getSnapshot().link, 'connected');
  assert.equal(JSON.parse(storage.values.get('paired-hr-strap.v1')!).id, 'AA:BB');
  await session.forget();
  assert.equal(session.getSnapshot().link, 'idle');
  assert.equal(storage.values.has('paired-hr-strap.v1'), false);
});

test('Bluetooth turned off during a workout waits, then reconnects', async () => {
  const { session, ble } = await pairedSession();
  session.hold('workout', true);
  await settle();
  ble.radio('off');
  ble.drop();
  assert.equal(session.getSnapshot().link, 'radioOff');
  ble.radio('on');
  await settle();
  assert.equal(session.getSnapshot().link, 'connected');
});

test('the strap card and workout readout name what blocks the link', async () => {
  const { strapBlocker, strapLinkLabel } = await import('../src/features/devices/strap/labels.ts');
  const { session } = await pairedSession();
  const base = session.getSnapshot();
  assert.equal(strapBlocker(base), null);
  assert.equal(strapBlocker({ ...base, available: false })?.title, 'Update TrainingAi Preview');
  assert.equal(
    strapBlocker({ ...base, permission: 'denied' })?.title,
    'Bluetooth permission needed',
  );
  const unpaired = { ...base, paired: null, permission: 'denied' as const };
  assert.equal(strapBlocker(unpaired), null, 'not asked yet: the pair button asks');
  assert.equal(
    strapBlocker({ ...unpaired, permissionAsked: true })?.title,
    'Bluetooth permission needed',
  );
  assert.match(strapBlocker({ ...base, permission: 'blocked' })!.message, /Settings/);
  assert.equal(strapBlocker({ ...base, radio: 'off' })?.title, 'Bluetooth is off');
  assert.equal(strapLinkLabel({ ...base, link: 'waiting' }), 'Strap not reachable — retrying');
});

test('the rest card smooths, filters and zones the trace like the current app', async () => {
  const { liveHrView } = await import('../src/features/devices/strap/labels.ts');
  const { session, ble, clock } = await pairedSession();
  session.hold('workout', true);
  await settle();
  // A strap-on 0 never shows as a number, with or without a trace.
  ble.beat(bytes(0x06, 0));
  let view = liveHrView(session.getSnapshot(), clock.now(), null, null);
  assert.equal(view.bpm, null);
  assert.equal(view.message, 'Waiting for your strap…');
  for (const bpm of [120, 124, 122, 180, 126]) {
    await clock.advance(1_000);
    ble.beat(bytes(0x06, bpm));
  }
  const snapshot = session.getSnapshot();
  // Once three readings stand, 180 jumps more than 30 bpm off their median: dropped from the trace, as in exercise-trace.
  assert.deepEqual(
    snapshot.trace.map((x) => x.bpm),
    [120, 124, 122, 126],
  );
  view = liveHrView(snapshot, clock.now(), null, { maxHr: 190, restingHr: 60 });
  assert.deepEqual(
    view.points.map((x) => x.bpm),
    [122, 122, 124, 124],
  );
  assert.equal(view.bpm, 124);
  assert.equal(view.live, true);
  // Zone 2 starts at 60 % of reserve: 60 + 0.6 × 130 = 138.
  assert.deepEqual([view.zone?.name, view.zone?.color], ['Recovery', '#3b82f6']);
  assert.equal(
    liveHrView({ ...snapshot, trace: [], bpm: 140 }, clock.now(), null, {
      maxHr: 190,
      restingHr: 60,
    }).zone?.name,
    'Light',
  );
  // The rest window starts at the rest, not the workout.
  assert.equal(liveHrView(snapshot, clock.now(), 3_000, null).points.length, 2);
  // Held and dimmed after 8 s without a beat, or once the link drops.
  assert.equal(liveHrView(snapshot, clock.now() + 9_000, null, null).stale, true);
  ble.drop();
  const dropped = liveHrView(session.getSnapshot(), clock.now(), null, null);
  assert.deepEqual([dropped.bpm, dropped.stale], [124, true]);
});

test('a permission granted in Android Settings is noticed on return', async () => {
  const { session, ble } = await pairedSession({ permission: 'blocked' });
  session.hold('workout', true);
  await settle();
  assert.deepEqual(
    [session.getSnapshot().permission, session.getSnapshot().link],
    ['blocked', 'idle'],
  );
  ble.grant('granted');
  // What the provider does when the app becomes active again.
  await session.retry();
  await settle();
  assert.deepEqual(
    [session.getSnapshot().permission, session.getSnapshot().link],
    ['granted', 'connected'],
  );
});

test('samples recorded while signed out wait for the account, never for another one', async () => {
  const { session, ble, clock, posts, outbox } = await pairedSession({ noOutbox: true });
  session.hold('workout', true);
  await settle();
  for (let i = 0; i < 45; i++) {
    ble.beat(bytes(0x06, 120));
    await clock.advance(1_000);
  }
  assert.deepEqual(posts, []);
  session.setOutbox(outbox('u1'));
  await settle();
  assert.equal(posts.flat().length, 45);

  // Signed out mid-workout, then a different account signs in: those samples are not theirs.
  session.setOutbox(null);
  ble.beat(bytes(0x06, 121));
  await clock.advance(10_000);
  session.setOutbox(outbox('u2'));
  await settle();
  assert.equal(posts.flat().length, 45);
});

test('a failed notification subscription is a lost link, and it reconnects', async () => {
  const { session, ble, clock } = await pairedSession();
  session.hold('workout', true);
  await settle();
  ble.failNotifications();
  assert.equal(session.getSnapshot().link, 'waiting');
  assert.ok(ble.log.includes('disconnect'));
  await clock.advance(2_000);
  assert.equal(session.getSnapshot().link, 'connected');
});

test('the firmware revision is recorded once, after pairing', async () => {
  const { session, storage, clock } = await pairedSession({ firmware: '3.0.35' });
  session.hold('settings', true);
  await clock.advance(1);
  assert.equal(session.getSnapshot().paired?.firmware, '3.0.35');
  assert.equal(JSON.parse(storage.values.get('paired-hr-strap.v1')!).firmware, '3.0.35');
});

test('the live-bpm line words each link state, never "connecting" for a Bluetooth or permission fault', async () => {
  const { session } = await pairedSession();
  const base = session.getSnapshot();
  const labels = (['connected', 'connecting', 'waiting', 'radioOff', 'idle'] as const).map((link) =>
    liveBpmWaitingText({ ...base, link }),
  );
  assert.equal(labels[0], 'Waiting for a reading…');
  assert.equal(labels[3], 'Bluetooth is off');
  assert.equal(labels[2], 'Strap not reachable — retrying');
  for (const [i, link] of (['connecting', 'waiting', 'radioOff', 'idle'] as const).entries())
    assert.equal(labels[i + 1], strapLinkLabel({ ...base, link }));
  assert.equal(new Set(labels).size, 5);
});

test('the prescribed-run card hints at pairing only when no strap is paired', async () => {
  const { session } = await pairedSession();
  const base = session.getSnapshot();
  assert.ok(base.paired);
  assert.equal(noStrapHint(base), null);
  assert.match(noStrapHint({ ...base, paired: null })!, /Pair a chest strap/);
});

// A raw PMD ACC frame (type 0x00): 10-byte header, then n samples of int16 LE x, y, z. Every sample
// is (0, 0, `mg`), so its magnitude is `mg`.
function accFrame(count: number, mg = 1000) {
  const out = [0x02, 0, 0, 0, 0, 0, 0, 0, 0, 0x00];
  for (let i = 0; i < count; i++) out.push(0, 0, 0, 0, mg & 0xff, (mg >> 8) & 0xff);
  return new Uint8Array(out);
}

test('the accelerometer starts on a guided walk, batches a second of magnitudes and stops after (#3525)', async () => {
  const { session, ble, clock } = await pairedSession();
  const batches: { magnitudes: number[]; sampleRate: number; at: number }[] = [];
  session.onAccelerometer((batch) => batches.push(batch));
  session.hold('activity', true);
  await settle();
  assert.equal(session.getSnapshot().accel, 'off');
  session.setAccelerometer(true);
  await settle();
  assert.deepEqual(ble.log.filter((x) => x.startsWith('acc')), ['acc start']);
  assert.equal(session.getSnapshot().accel, 'starting', 'asked for, no frame yet');
  ble.accelFrame(accFrame(36));
  assert.equal(session.getSnapshot().accel, 'streaming');
  assert.equal(batches.length, 0, 'under a second of samples is held back');
  await clock.advance(700);
  ble.accelFrame(accFrame(36));
  assert.equal(batches.length, 1);
  assert.equal(batches[0].magnitudes.length, 72);
  assert.deepEqual(batches[0].magnitudes.slice(0, 2), [1000, 1000]);
  assert.equal(batches[0].sampleRate, 50);
  assert.equal(batches[0].at, 700);
  session.setAccelerometer(false);
  assert.deepEqual(ble.log.filter((x) => x.startsWith('acc')), ['acc start', 'acc stop']);
  assert.equal(session.getSnapshot().accel, 'off');
  ble.accelFrame(accFrame(60));
  assert.equal(batches.length, 1, 'nothing after the walk');
  // The heart-rate hold carries on: the activity is not over.
  assert.equal(session.getSnapshot().link, 'connected');
});

test('the accelerometer is reference-counted: the last release stops it, an early one does not (#3594)', async () => {
  const { session, ble } = await pairedSession();
  session.hold('activity', true);
  await settle();
  const pacer = session.holdAccelerometer();
  const readout = session.holdAccelerometer();
  await settle();
  assert.deepEqual(ble.log.filter((x) => x.startsWith('acc')), ['acc start'], 'one stream for two readers');
  pacer();
  pacer(); // a second release of the same hold counts for nothing
  assert.equal(session.getSnapshot().accel, 'starting', 'the readout still holds it');
  assert.deepEqual(ble.log.filter((x) => x.startsWith('acc')), ['acc start']);
  readout();
  assert.equal(session.getSnapshot().accel, 'off');
  assert.deepEqual(ble.log.filter((x) => x.startsWith('acc')), ['acc start', 'acc stop']);
  // A fresh hold after the last release starts it again.
  const again = session.holdAccelerometer();
  await settle();
  assert.deepEqual(ble.log.filter((x) => x.startsWith('acc')), ['acc start', 'acc stop', 'acc start']);
  again();
});

test('the accelerometer waits for the link and restarts after a drop', async () => {
  const { session, ble, clock } = await pairedSession();
  session.setAccelerometer(true);
  assert.equal(session.getSnapshot().accel, 'starting');
  assert.deepEqual(ble.log.filter((x) => x.startsWith('acc')), [], 'no link yet');
  session.hold('activity', true);
  await settle();
  assert.deepEqual(ble.log.filter((x) => x.startsWith('acc')), ['acc start']);
  ble.drop();
  assert.equal(session.getSnapshot().accel, 'starting', 'still wanted, waiting for the new link');
  await clock.advance(2_000);
  await settle();
  assert.deepEqual(
    ble.log.filter((x) => x.startsWith('acc')),
    ['acc start', 'acc stop', 'acc start'],
  );
  ble.accelFrame(accFrame(20));
  assert.equal(session.getSnapshot().accel, 'streaming');
});

test('a strap without PMD, or a stream that fails, reports the accelerometer unavailable', async () => {
  const none = await pairedSession({ noPmd: true });
  none.session.hold('activity', true);
  await settle();
  none.session.setAccelerometer(true);
  await settle();
  assert.equal(none.session.getSnapshot().accel, 'unavailable');
  assert.equal(none.session.getSnapshot().link, 'connected', 'heart rate is unaffected');
  none.session.setAccelerometer(false);
  assert.equal(none.session.getSnapshot().accel, 'off');

  const failing = await pairedSession();
  failing.session.hold('activity', true);
  await settle();
  failing.session.setAccelerometer(true);
  await settle();
  failing.ble.failAccelerometer();
  assert.equal(failing.session.getSnapshot().accel, 'unavailable');
  assert.ok(failing.ble.log.includes('acc stop'));
});

test('a stream error that beats the disconnect does not leave "unavailable" up after the reconnect (#3541)', async () => {
  const { session, ble, clock } = await pairedSession();
  session.hold('activity', true);
  await settle();
  session.setAccelerometer(true);
  await settle();
  ble.failAccelerometer();
  assert.equal(session.getSnapshot().accel, 'unavailable');
  ble.drop();
  assert.equal(session.getSnapshot().accel, 'unavailable', 'kept while the link is down');
  await clock.advance(2_000);
  await settle();
  assert.equal(session.getSnapshot().accel, 'starting', 'cleared once the new link restarts the stream');
});

test('a malformed frame is ignored and releasing the walk stops the stream', async () => {
  const { session, ble } = await pairedSession();
  session.hold('activity', true);
  await settle();
  session.setAccelerometer(true);
  await settle();
  ble.accelFrame(new Uint8Array([0x02, 1, 2]));
  assert.equal(session.getSnapshot().accel, 'starting');
  session.dispose();
  assert.ok(ble.log.includes('acc stop'));
});

test('an activity holds the strap in the background only while the recording service runs (#3541)', () => {
  assert.equal(activityHoldWanted(true, 'background'), true);
  assert.equal(activityHoldWanted(true, 'active'), true);
  assert.equal(activityHoldWanted(false, 'active'), true);
  assert.equal(activityHoldWanted(false, 'background'), false);
  assert.equal(activityHoldWanted(false, 'inactive'), false);
});

test('the recording service starting mid-walk keeps the link and the trace (#3541)', async () => {
  const { session, ble } = await pairedSession();
  let state = 'active';
  const appListeners = new Set<(s: string) => void>();
  const appState = {
    get currentState() {
      return state;
    },
    addEventListener: (_t: 'change', l: (s: string) => void) => {
      appListeners.add(l);
      return { remove: () => appListeners.delete(l) };
    },
  };
  const hold = holdStrapForActivity(session, appState, false);
  await settle();
  ble.beat(bytes(0x16, 120, 0x00, 0x02));
  const before = session.getSnapshot();
  assert.equal(before.recording, true);
  assert.equal(before.trace.length > 0, true);
  const disconnects = ble.log.filter((x) => x === 'disconnect').length;
  hold.update(true);
  await settle();
  assert.equal(session.getSnapshot().link, 'connected');
  assert.equal(session.getSnapshot().recording, true);
  assert.deepEqual(session.getSnapshot().trace, before.trace);
  assert.equal(ble.log.filter((x) => x === 'disconnect').length, disconnects);
  // With the service running, backgrounding keeps the hold; the walk ending releases it.
  state = 'background';
  appListeners.forEach((l) => l(state));
  assert.equal(session.getSnapshot().recording, true);
  hold.release();
  await settle();
  assert.equal(session.getSnapshot().recording, false);
  assert.equal(session.getSnapshot().link, 'idle');
  assert.equal(appListeners.size, 0);
});

test('an indoor activity with its service running keeps the strap through the background (#3595)', async () => {
  for (const answer of ['on', 'failed'] as const) {
    const { session, ble } = await pairedSession();
    let state = 'active';
    const appListeners = new Set<(s: string) => void>();
    const appState = {
      get currentState() {
        return state;
      },
      addEventListener: (_t: 'change', l: (s: string) => void) => {
        appListeners.add(l);
        return { remove: () => appListeners.delete(l) };
      },
    };
    // As ActivityProvider and useRouteRecording wire it: the hold starts with the walk, the
    // connected-device service a moment later.
    const hold = holdStrapForActivity(session, appState, isActivityServiceRunning());
    const stop = runActivityService(
      {
        start: async () =>
          answer === 'on' ? { result: 'on', stop: async () => {} } : { result: 'failed' },
      },
      { title: 'TrainingAi · Activity', body: 'Tracking your treadmill' },
      () => hold.update(isActivityServiceRunning()),
    );
    await settle();
    ble.beat(bytes(0x16, 120, 0x00, 0x02));
    const disconnects = ble.log.filter((x) => x === 'disconnect').length;
    state = 'background';
    appListeners.forEach((l) => l(state));
    await settle();
    if (answer === 'on') {
      assert.equal(session.getSnapshot().recording, true, 'the screen going off keeps the hold');
      assert.equal(session.getSnapshot().link, 'connected');
      assert.equal(ble.log.filter((x) => x === 'disconnect').length, disconnects);
      const trace = session.getSnapshot().trace.length;
      ble.beat(bytes(0x16, 121, 0x00, 0x02));
      assert.equal(session.getSnapshot().trace.length > trace, true, 'beats keep landing while locked');
    } else {
      // Refused: the hold is foreground-only, as before, and the screen shows the notice.
      assert.equal(session.getSnapshot().recording, false);
    }
    stop();
    hold.release();
    await settle();
    assert.equal(isActivityServiceRunning(), false);
    assert.equal(session.getSnapshot().link, 'idle');
  }
});

test('holding the activity twice does not reset the recording (#3541)', async () => {
  const { session, ble } = await pairedSession();
  session.hold('activity', true);
  await settle();
  ble.beat(bytes(0x16, 120, 0x00, 0x02));
  const trace = session.getSnapshot().trace;
  session.hold('activity', true);
  assert.deepEqual(session.getSnapshot().trace, trace);
});

test('the strap publishes how many samples wait to upload, for Data & Sync to count (#3655)', async () => {
  const { session, ble, clock } = await pairedSession({ noOutbox: true });
  let online = false;
  session.setOutbox(
    new HrOutbox(memoryStorage(), {
      origin: 'https://example.test',
      userId: 'u1',
      post: async () => {
        if (!online) throw new Error('Offline');
        return { ok: true };
      },
    }),
  );
  await settle();
  assert.equal(session.getSnapshot().queued, 0);
  session.hold('workout', true);
  await settle();
  for (let i = 0; i < 3; i++) {
    ble.beat(bytes(0x06, 120));
    await clock.advance(1_000);
  }
  await clock.advance(10_000);
  await settle();
  assert.ok(session.getSnapshot().queued > 0, 'kept on the phone while offline');
  online = true;
  session.sync();
  await settle();
  await settle();
  assert.equal(session.getSnapshot().queued, 0);
  session.setOutbox(null);
  assert.equal(session.getSnapshot().queued, 0);
});

// #4373: the dropped-sample line is the signed-in account's own, and it goes away after a clean upload.
const refusing = () => Promise.reject(new ApiError(400, undefined, undefined, undefined, true));
// Since #4719 a refused batch is kept and set aside; it counts as dropped when a person discards it.
const aging = () => {
  let at = 1_000_000;
  return { now: () => (at += 3 * 60 * 60_000) };
};
async function refuseAndDiscard(outbox: HrOutbox) {
  for (let i = 0; i < 5; i++) await outbox.sync();
  for (const item of outbox.failed()) await outbox.discardRejected(item.id);
}

test('switching account publishes the new outbox\'s own dropped count at once (#4373)', async () => {
  const clock = fakeTimers();
  const session = new StrapSession({
    ble: fakeBle().adapter,
    storage: memoryStorage(),
    now: clock.now,
    timers: clock.timers,
  });
  const a = new HrOutbox(
    memoryStorage(),
    { origin: 'https://example.test', userId: 'a', post: refusing },
    undefined,
    aging(),
  );
  await a.append(samples(3));
  await refuseAndDiscard(a);
  session.setOutbox(a);
  await settle();
  assert.equal(session.getSnapshot().refused, 3);
  const b = new HrOutbox(memoryStorage(), {
    origin: 'https://example.test',
    userId: 'b',
    post: () => new Promise(() => {}),
  });
  await b.append(samples(2));
  session.setOutbox(b);
  assert.equal(session.getSnapshot().refused, 0);
  assert.equal(session.getSnapshot().queued, 2);
});

test('a clean upload after a drop clears the dropped count (#4373)', async () => {
  let fail = true;
  const outbox = new HrOutbox(
    memoryStorage(),
    {
      origin: 'https://example.test',
      userId: 'u1',
      post: async () => (fail ? refusing() : { ok: true }),
    },
    undefined,
    aging(),
  );
  await outbox.append(samples(3));
  await refuseAndDiscard(outbox);
  assert.equal(outbox.refusedSamples(), 3);
  await outbox.sync(); // nothing to send: the line stays until something uploads
  assert.equal(outbox.refusedSamples(), 3);
  fail = false;
  await outbox.append(samples(2));
  await outbox.sync();
  assert.equal(outbox.refusedSamples(), 0);
});

test('a pass that drops again, or stops on a retryable failure, keeps the count (#4373)', async () => {
  let mode: 'refuse' | 'retry' = 'refuse';
  const outbox = new HrOutbox(
    memoryStorage(),
    {
      origin: 'https://example.test',
      userId: 'u1',
      post: async () => (mode === 'refuse' ? refusing() : Promise.reject(new ApiError(429))),
    },
    undefined,
    aging(),
  );
  await outbox.append(samples(3));
  await refuseAndDiscard(outbox);
  mode = 'retry';
  await outbox.append(samples(2));
  await outbox.sync();
  assert.equal(outbox.refusedSamples(), 3);
});

// #4565 item 5: what the four-hour cap cuts is counted, saved with the queue, and said in the note.
test('the cap counts what it cuts, and the count survives a restart', async () => {
  const storage = memoryStorage();
  const connection = { origin: 'https://example.test', userId: 'u1', post: () => Promise.reject(new ApiError(503)) };
  const outbox = new HrOutbox(storage, connection);
  await outbox.append(samples(14_900));
  assert.equal(outbox.pending(), 14_400);
  assert.equal(outbox.refusedSamples(), 0);
  assert.equal(outbox.cutSamples(), 500);
  const reopened = new HrOutbox(storage, connection);
  await reopened.append(samples(10));
  assert.equal(reopened.cutSamples(), 510);
});

test('another account does not inherit the cut count', async () => {
  const storage = memoryStorage();
  const post = () => Promise.reject(new ApiError(503));
  await new HrOutbox(storage, { origin: 'https://example.test', userId: 'a', post }).append(samples(14_500));
  const b = new HrOutbox(storage, { origin: 'https://example.test', userId: 'b', post });
  await b.append(samples(1));
  assert.equal(b.cutSamples(), 0);
});

test('a clean upload that empties the queue clears the cut count, a failed one keeps it', async () => {
  let fail = true;
  const storage = memoryStorage();
  const connection = {
    origin: 'https://example.test',
    userId: 'u1',
    post: async () => (fail ? Promise.reject(new ApiError(503)) : { ok: true }),
  };
  const outbox = new HrOutbox(storage, connection);
  await outbox.append(samples(14_500));
  await outbox.sync();
  assert.equal(outbox.cutSamples(), 100);
  fail = false;
  await outbox.sync();
  assert.equal(outbox.pending(), 0);
  assert.equal(outbox.cutSamples(), 0);
  assert.equal(new HrOutbox(storage, connection).cutSamples(), 0);
});

test('the note names both causes in one line', () => {
  assert.equal(refusedSamplesNote(0, 0), null);
  assert.equal(
    refusedSamplesNote(0, 500),
    '500 heart-rate samples from your strap were dropped after more than four hours without a connection.',
  );
  assert.equal(
    refusedSamplesNote(3, 500),
    "503 heart-rate samples from your strap were dropped: 3 couldn't be uploaded, and 500 were dropped after more than four hours without a connection.",
  );
  assert.equal(refusedSamplesNote(3), "3 heart-rate samples from your strap couldn't be uploaded and were dropped.");
});

test('the session publishes the cut count', async () => {
  const clock = fakeTimers();
  const session = new StrapSession({ ble: fakeBle().adapter, storage: memoryStorage(), now: clock.now, timers: clock.timers });
  const outbox = new HrOutbox(memoryStorage(), { origin: 'https://example.test', userId: 'u1', post: () => new Promise(() => {}) });
  await outbox.append(samples(14_450));
  session.setOutbox(outbox);
  await settle();
  assert.equal(session.getSnapshot().cut, 50);
});
