import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';
import { ApiError } from '../src/features/account/api/client.ts';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { HistoryOutbox, overlayHistory } from '../src/features/workouts/data/HistoryOutbox.ts';
import { sqliteFixture } from './storage-fixture.ts';
import { prepareSession } from '../src/features/workouts/logging/session-options.ts';
import { workoutFixture } from './workout-fixture.ts';
import { buildCatalog } from '../src/features/workouts/catalog.ts';
import { builderSteps, generatedDraft } from '../src/features/programs/builder-model.ts';
import { programPayload } from '../src/features/programs/editor-model.ts';
import { daySpec, recapSpec, streakDataSpec } from '../src/features/workouts/data/models.ts';
import { homeStreak, trainingDays } from '../src/features/home/data/models.ts';
import { streakRestGapFor } from '@trainingai/shared/workout/day-streak';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { energySpec } from '../src/features/health/data/models.ts';

test('a successful write expires persisted views even if they were not opened in that app session', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = await createLocalStorage(db.database);
  const scope = storage.account('https://example.com', 'one');
  let value = 1;
  let reads = 0;
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: null,
    get: async () => {
      reads++;
      return { value };
    },
    post: async () => {
      value = 2;
      return {};
    },
  };
  const spec = { path: '/api/strength-trend', schema: z.object({ value: z.number() }) };
  await new WorkoutResources(scope, connection).load(spec);
  await new WorkoutResources(scope, connection).write('POST', '/api/sync/push', {}, [spec.path]);
  const restarted = new WorkoutResources(scope, connection);
  await restarted.load(spec);
  assert.equal(reads, 2);
  assert.equal(restarted.state(spec).data?.value, 2);
});

test('media requests share a download and a failed disk save does not hide loaded media', async () => {
  let downloads = 0;
  const image = 'data:image/png;base64,c2FtcGxl';
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: null,
    get: async () => null,
    post: async () => ({}),
    media: async () => {
      downloads++;
      return image;
    },
  };
  const storage = {
    get: async () => null,
    set: async () => {
      throw new Error('disk full');
    },
    remove: async () => {},
  };
  const resources = new WorkoutResources(storage, connection);
  const loaded = await Promise.all([
    resources.media('/exercise-media/press.gif'),
    resources.media('/exercise-media/press.gif'),
  ]);
  assert.deepEqual(loaded, [image, image]);
  assert.equal(downloads, 1);
});

test('saved views and drafts survive SQLite reopening, share reads and isolate accounts', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = await createLocalStorage(db.database);
  let calls = 0;
  let now = 100_000;
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: 'Australia/Brisbane',
    get: async () => {
      calls++;
      return { count: 5 };
    },
    post: async () => ({}),
  };
  const spec = { path: '/api/weekly-stats', schema: z.object({ count: z.number() }) };
  const scope = storage.account(connection.origin, connection.userId);
  const resources = new WorkoutResources(scope, connection, () => now);
  await Promise.all([resources.load(spec), resources.load(spec)]);
  assert.equal(calls, 1);
  await resources.saveDraft('program-new', { name: 'Unsaved plan' });
  const restored = new WorkoutResources(scope, connection, () => now);
  await restored.load(spec);
  assert.equal(calls, 1);
  assert.equal(restored.state(spec).data?.count, 5);
  assert.deepEqual(await restored.draft('program-new', z.object({ name: z.string() })), {
    name: 'Unsaved plan',
  });
  now += 300_000;
  await restored.load(spec);
  assert.equal(calls, 2);
  const other = new WorkoutResources(
    storage.account(connection.origin, 'two'),
    {
      ...connection,
      userId: 'two',
      get: async () => {
        throw new ApiError(403);
      },
    },
    () => now,
  );
  await other.load(spec);
  assert.equal(other.state(spec).data, null);
  assert.equal(await other.draft('program-new', z.object({ name: z.string() })), null);
});

test('tap-to-load cards only read local cache until opened; invalidated in-flight reads cannot replace fresh data', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = await createLocalStorage(db.database);
  let calls = 0;
  let value = 1;
  let release!: () => void;
  let hold = false;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const spec = { path: '/api/next-session/prescription', schema: z.object({ value: z.number() }) };
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: null,
    get: async () => {
      calls++;
      const snapshot = value;
      if (hold) {
        hold = false;
        await waiting;
      }
      return { value: snapshot };
    },
    post: async () => ({}),
  };
  const resources = new WorkoutResources(storage.account(connection.origin, 'one'), connection);
  await resources.load(spec, false, true);
  assert.equal(calls, 0);
  await resources.load(spec);
  assert.equal(calls, 1);
  hold = true;
  const fetching = resources.load(spec, true);
  while (calls < 2) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  value = 2;
  resources.invalidate([spec.path]);
  release();
  await fetching;
  assert.equal(calls, 3);
  assert.equal(resources.state(spec).data?.value, 2);
});

test('offline history edits replay ordered stable identities and preserve pending changes on rejection', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = await createLocalStorage(db.database);
  const scope = storage.account('https://example.com', 'one');
  let online = false;
  const ids: string[] = [];
  let sequence = 1;
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: null,
    get: async () => null,
    post: async (_path: string, body: unknown) => {
      const change = (body as { mutations: { id: string }[] }).mutations[0];
      ids.push(change.id);
      if (!online) {
        throw new Error('offline');
      }
      return { processed: 1, errors: [] };
    },
  };
  const queue = new HistoryOutbox(
    scope,
    connection,
    () => `20000000-0000-4000-8000-${String(sequence++).padStart(12, '0')}`,
    () => {},
    () => 1_760_000_000_000,
  );
  await queue.initialize();
  const id = '10000000-0000-4000-8000-000000000003';
  await queue.enqueue('exercise_log_edit', '2026-10-11', {
    exerciseLogId: id,
    weights: [70],
    reps: [8],
  });
  await queue.sync();
  assert.equal(queue.getSnapshot().operations.length, 1);
  queue.cancel();
  const restored = new HistoryOutbox(
    scope,
    connection,
    () => `20000000-0000-4000-8000-${String(sequence++).padStart(12, '0')}`,
    () => {},
  );
  await restored.initialize();
  await restored.sync();
  const pending = restored.getSnapshot().operations;
  assert.equal(pending[0].payload.editedAt, 1_760_000_000_000);
  assert.deepEqual(
    overlayHistory(
      [{ exerciseLogId: id, workoutSessionId: 'session', setWeights: [60], reps: [6] }],
      pending,
    )[0].setWeights,
    [70],
  );
  online = true;
  await restored.sync();
  assert.equal(restored.getSnapshot().operations.length, 0);
  assert.ok(ids.every((id) => id === ids[0]));
  await assert.rejects(
    restored.enqueue('exercise_log_edit', '2026-10-11', {
      exerciseLogId: id,
      weights: [Infinity],
      reps: [8],
    }),
  );
});

test('a history edit made with the phone clock out of range is queued without a stamp, not refused (issue 2721)', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = await createLocalStorage(db.database);
  const scope = storage.account('https://example.com', 'one');
  const pushed: Record<string, unknown>[] = [];
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: null,
    get: async () => null,
    post: async (_path: string, body: unknown) => {
      pushed.push((body as { mutations: { payload: Record<string, unknown> }[] }).mutations[0].payload);
      return { processed: 1, errors: [] };
    },
  };
  // A clock reset to 1970, below the stamp's range.
  const queue = new HistoryOutbox(scope, connection, () => '20000000-0000-4000-8000-000000000099', () => {}, () => 0);
  await queue.initialize();
  await queue.enqueue('exercise_log_edit', '2026-10-11', {
    exerciseLogId: '10000000-0000-4000-8000-000000000004',
    weights: [70],
    reps: [8],
  });
  await queue.sync();
  assert.equal(pushed.length, 1);
  assert.equal('editedAt' in pushed[0], false);
  assert.equal(queue.getSnapshot().operations.length, 0);
  queue.cancel();
});

test('full and per-exercise overrides restore server-provided styles without altering the cached prescription', () => {
  const fixture = workoutFixture();
  const session = buildCatalog(fixture.meta, fixture.next, fixture.all, fixture.reader).program!
    .sessions[0];
  session.exercises[0].deloaded = true;
  session.exercises[0].preDeloadStyle = [{ number: 1, reps: 5, percent: 80, restSeconds: 120 }];
  session.exercises[0].preDeloadSets = 1;
  const full = prepareSession(session, { fullOverride: true, durationPreset: 30 });
  assert.equal(full.exercises[0].deloaded, false);
  assert.equal(full.exercises[0].sets[0].percent, 80);
  assert.equal(full.budgetMinutes, 30);
  assert.equal(session.exercises[0].deloaded, true);
  const missing = prepareSession(
    { ...session, exercises: [{ ...session.exercises[0], preDeloadStyle: null }] },
    { fullOverride: true },
  );
  assert.equal(missing.exercises[0].deloaded, true);
});

test('builder skips the questions an approach has no use for and preserves exercise IDs across save retries', () => {
  assert.deepEqual(builderSteps('ai'), [1, 2, 3, 4, 5, 6, 7, 11]);
  assert.deepEqual(builderSteps('linear'), [1, 2, 3, 4, 5, 6, 7, 9, 10]);
  let sequence = 1;
  const inputs = {
    programName: 'Plan',
    equipment: ['barbell'],
    sessionsPerWeek: 3,
    timePerSessionMinutes: 60,
    musclesToFocus: ['Chest'],
    goal: 'strength' as const,
    progressionMode: 'phase' as const,
    phaseStructureName: 'Strength',
    totalWeeks: 12,
    blockWeeks: null,
    scheduleType: 'rotation' as const,
    rotationRestAfterN: 3,
    weeklyDays: [0, 2, 4],
  };
  const draft = generatedDraft(
    {
      name: 'Plan',
      phaseStructureName: 'Strength',
      phaseSetId: 'set',
      reasoning: '',
      phases: [],
      sessions: [
        {
          name: 'Upper',
          icon: '💪',
          exercises: [
            {
              name: 'Bench press',
              exerciseRole: 'primary',
              mainMuscles: ['chest'],
              secondaryMuscles: ['triceps'],
              progressionStyleId: 'style',
            },
          ],
        },
      ],
    },
    inputs,
    () => `20000000-0000-4000-8000-${String(sequence++).padStart(12, '0')}`,
  );
  const first = programPayload(draft);
  const second = programPayload({ ...draft, name: 'Renamed' });
  assert.equal(
    first.program.sessions?.[0].exercises?.[0].id,
    second.program.sessions?.[0].exercises?.[0].id,
  );
  assert.equal(first.program.schedule?.restAfterN, 3);

  const noLimit = generatedDraft(
    { name: 'Untimed', phaseStructureName: '', phaseSetId: '', reasoning: '', phases: [], sessions: [
      { name: 'Session', icon: '💪', exercises: [{ name: 'Squat', exerciseRole: 'primary', mainMuscles: ['quads'], secondaryMuscles: [] }] },
    ] },
    { ...inputs, timePerSessionMinutes: null },
    () => `20000000-0000-4000-8000-${String(sequence++).padStart(12, '0')}`,
  );
  assert.equal(noLimit.sessions[0].timeBudgetMinutes, 0);
  assert.equal(programPayload(noLimit).program.sessions?.[0].timeBudgetMinutes, 0);
  assert.equal(draft.sessions[0].timeBudgetMinutes, 60);
});

test('deleting a session removes its day from the long streak window and the streak', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = await createLocalStorage(db.database);
  const scope = storage.account('https://example.com', 'one');
  const today = '2026-10-17';
  const gap = streakRestGapFor(null);
  const deleted = shiftDateStr(today, -gap);
  const sessionId = '10000000-0000-4000-8000-000000000001';
  const trainedDays: Record<string, string[]> = {};
  // One session every `gap` days: each day is the only bridge to the one before it.
  for (let back = 0; back < 60 * gap; back += gap) {
    trainedDays[shiftDateStr(today, -back).replace(/-/g, '/')] = ['Push'];
  }
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: null,
    get: async (path: string) =>
      path === '/api/streak-data'
        ? { trainedDays }
        : {
            date: deleted,
            exercises: [
              {
                name: 'Bench',
                sessionName: 'Push',
                exerciseType: null,
                weightKg: 60,
                setWeights: [60],
                sets: 1,
                reps: [8],
                timeToCompleteSet: null,
                loggedAt: null,
                exerciseLogId: '10000000-0000-4000-8000-000000000002',
                workoutSessionId: sessionId,
              },
            ],
          },
    post: async () => ({}),
  };
  const resources = new WorkoutResources(scope, connection);
  await resources.load(daySpec(deleted));
  await resources.load(streakDataSpec);
  const before = trainingDays([resources.state(streakDataSpec).data?.trainedDays], []);
  assert.ok(before[deleted]);
  const streakBefore = homeStreak(before, today, null);
  resources.applyHistory({
    id: '10000000-0000-4000-8000-000000000003',
    domain: 'workout_session_delete',
    date: deleted,
    payload: { workoutSessionId: sessionId },
  });
  const after = trainingDays([resources.state(streakDataSpec).data?.trainedDays], []);
  assert.equal(after[deleted], undefined);
  assert.ok(after[today]);
  assert.ok(streakBefore > homeStreak(after, today, null));
});

test('the done screen makes no recap request until the recap is asked for (#2111)', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = await createLocalStorage(db.database);
  const paths: string[] = [];
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: null,
    get: async (path: string) => {
      paths.push(path);
      return { recap: 'Solid session.' };
    },
    post: async () => ({}),
  };
  const resources = new WorkoutResources(storage.account(connection.origin, 'one'), connection);
  const spec = recapSpec('workout-1');
  // What the card does on every render before the button is pressed.
  await resources.load(spec, false, true);
  assert.deepEqual(paths, []);
  assert.equal(resources.state(spec).data, null);
  // Pressing "Write me a recap".
  await resources.load(spec, false, false);
  assert.deepEqual(paths, ['/api/workout-sessions/workout-1/recap']);
  assert.equal(resources.state(spec).data?.recap, 'Solid session.');
});

test('a "no connection" notice clears when the next read succeeds, and stays while reads fail (#4276)', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = await createLocalStorage(db.database);
  let now = 1_000_000;
  let mode: "ok" | "down" = "ok";
  let reads = 0;
  const connection = {
    origin: "https://example.com",
    userId: "one",
    timezone: null,
    get: async () => {
      reads++;
      if (mode === "down") throw new TypeError("Network request failed");
      return { count: 7 };
    },
    post: async () => ({}),
  };
  const spec = {
    path: "/api/workout-data",
    schema: z.object({ count: z.number() }),
    ttl: 60_000,
  };
  const resources = new WorkoutResources(
    storage.account("https://example.com", "one"),
    connection,
    () => now,
  );
  await resources.load(spec);
  assert.equal(resources.state(spec).error, null);

  mode = "down";
  now += 120_000;
  await resources.load(spec);
  assert.match(
    resources.state(spec).error ?? "",
    /Showing saved data\. \(no connection\)/,
  );
  assert.equal(resources.state(spec).data?.count, 7);

  // Still failing after the backoff: the retry runs, fails, and the notice stays.
  now += 120_000;
  const before = reads;
  await resources.retryFailed();
  assert.equal(reads, before + 1);
  assert.match(resources.state(spec).error ?? "", /no connection/);

  // The connection is back: the next retry reads fresh data and the notice is gone.
  mode = "ok";
  now += 600_000;
  await resources.retryFailed();
  assert.equal(resources.state(spec).error, null);
  assert.equal(resources.state(spec).data?.count, 7);
  // Nothing shows a notice now, so a retry makes no request.
  const settled = reads;
  await resources.retryFailed();
  assert.equal(reads, settled);
});

// #4497. The server marks an energy answer that lost a read (`degraded`). Such an answer must never replace
// or be saved over a good one held for the same day; the next retry pass reads again.
test('a degraded answer keeps the good copy of the same day, and a good answer replaces it', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = await createLocalStorage(db.database);
  const scope = storage.account('https://example.com', 'one');
  const answers: Array<Record<string, unknown>> = [
    { date: '2026-12-09', eaten: 500, balance: null },
    { date: '2026-12-09', eaten: 0, balance: null, degraded: ['food'] },
    { date: '2026-12-09', eaten: 500, balance: null },
  ];
  let reads = 0;
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: null,
    get: async () => answers[reads++],
    post: async () => ({}),
  };
  let clock = 0;
  const spec = energySpec('2026-12-09');
  const resources = new WorkoutResources(scope, connection, () => clock);
  await resources.load(spec);
  assert.equal((resources.state(spec).data as { eaten?: number })?.eaten, 500);
  clock += 6 * 60_000;
  await resources.load(spec);
  // The lesser answer arrived; the phone still shows, and holds saved, the good one.
  assert.equal((resources.state(spec).data as { eaten?: number })?.eaten, 500);
  assert.equal(resources.state(spec).error, null);
  const restarted = new WorkoutResources(scope, connection, () => clock);
  await restarted.load(spec, false, true);
  assert.equal((restarted.state(spec).data as { eaten?: number })?.eaten, 500);
  // Re-read soon: not before the view's own backoff, then through the retry pass.
  await resources.retryFailed();
  assert.equal(reads, 2);
  clock += 31_000;
  await resources.retryFailed();
  assert.equal(reads, 3);
  assert.equal((resources.state(spec).data as { degraded?: string[] })?.degraded, undefined);
});

test('a degraded answer is shown when no good copy of that day is held, and never over another day', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const scope = (await createLocalStorage(db.database)).account('https://example.com', 'one');
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: null,
    get: async (_path: string, query?: Record<string, string>) => ({
      date: query?.date,
      eaten: 0,
      balance: null,
      degraded: ['food'],
    }),
    post: async () => ({}),
  };
  const resources = new WorkoutResources(scope, connection);
  const today = energySpec('2026-12-09');
  await resources.load(today);
  assert.deepEqual((resources.state(today).data as { degraded?: string[] })?.degraded, ['food']);
});

test('a degraded answer with no good copy is read again after the backoff, not after the full lifetime', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const scope = (await createLocalStorage(db.database)).account('https://example.com', 'one');
  const answers: Array<Record<string, unknown>> = [
    { date: '2026-12-09', eaten: 0, balance: null, degraded: ['food'] },
    { date: '2026-12-09', eaten: 500, balance: null },
  ];
  let reads = 0;
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: null,
    get: async () => answers[Math.min(reads++, answers.length - 1)],
    post: async () => ({}),
  };
  let clock = 0;
  const spec = energySpec('2026-12-09');
  const resources = new WorkoutResources(scope, connection, () => clock);
  await resources.load(spec);
  assert.equal((resources.state(spec).data as { eaten?: number })?.eaten, 0);
  assert.equal(resources.state(spec).error, null, 'shown without an error notice');
  // Not at once (no tight loop), then through the retry pass once the backoff has run.
  await resources.retryFailed();
  await resources.load(spec);
  assert.equal(reads, 1);
  clock += 31_000;
  await resources.retryFailed();
  assert.equal(reads, 2);
  assert.equal((resources.state(spec).data as { eaten?: number })?.eaten, 500);
  // A good answer ends it: nothing more is read until the view's own lifetime has passed.
  clock += 31_000;
  await resources.retryFailed();
  await resources.load(spec);
  assert.equal(reads, 2);
});

test('a saved copy that carries the mark is shown on reopening and read again at once', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const scope = (await createLocalStorage(db.database)).account('https://example.com', 'one');
  const answers: Array<Record<string, unknown>> = [
    { date: '2026-12-09', eaten: 0, balance: null, degraded: ['food'] },
    { date: '2026-12-09', eaten: 500, balance: null },
  ];
  let reads = 0;
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: null,
    get: async () => answers[Math.min(reads++, answers.length - 1)],
    post: async () => ({}),
  };
  let clock = 0;
  const spec = energySpec('2026-12-09');
  await new WorkoutResources(scope, connection, () => clock).load(spec);
  assert.equal(reads, 1);
  // The app is closed and opened a minute later: well inside the five minutes a saved copy is trusted for.
  clock += 60_000;
  const reopened = new WorkoutResources(scope, connection, () => clock);
  await reopened.load(spec);
  assert.equal(reads, 2, 'the marked copy is not trusted as fresh');
  assert.equal((reopened.state(spec).data as { eaten?: number })?.eaten, 500);
  // A good saved copy is still trusted, as before.
  clock += 60_000;
  const again = new WorkoutResources(scope, connection, () => clock);
  await again.load(spec);
  assert.equal(reads, 2);
});

test('a good copy outranks marked answers for half an hour, not all day', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const scope = (await createLocalStorage(db.database)).account('https://example.com', 'one');
  let answer: Record<string, unknown> = { date: '2026-12-09', eaten: 500, balance: null };
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: null,
    get: async () => answer,
    post: async () => ({}),
  };
  let clock = 0;
  const spec = energySpec('2026-12-09');
  const resources = new WorkoutResources(scope, connection, () => clock);
  await resources.load(spec);
  // From here one read never recovers: every answer is marked, with a figure that has moved on.
  answer = { date: '2026-12-09', eaten: 800, balance: null, degraded: ['heart rate'] };
  const shown = () => (resources.state(spec).data as { eaten?: number })?.eaten;
  for (let minute = 6; minute <= 30; minute += 6) {
    clock = minute * 60_000;
    await resources.load(spec, true);
    assert.equal(shown(), 500, `held at ${minute} minutes`);
  }
  clock = 31 * 60_000;
  await resources.load(spec, true);
  assert.equal(shown(), 800, 'after half an hour the newer answer is shown, mark and all');
  assert.deepEqual((resources.state(spec).data as { degraded?: string[] })?.degraded, ['heart rate']);
  // The same limit holds for a copy read back from storage after the app is reopened.
  const reopened = new WorkoutResources(scope, connection, () => clock);
  await reopened.load(spec);
  assert.equal((reopened.state(spec).data as { eaten?: number })?.eaten, 800);
  // And a good answer starts a fresh half hour.
  answer = { date: '2026-12-09', eaten: 900, balance: null };
  clock += 6 * 60_000;
  await resources.load(spec, true);
  assert.equal(shown(), 900);
  answer = { date: '2026-12-09', eaten: 0, balance: null, degraded: ['food'] };
  clock += 6 * 60_000;
  await resources.load(spec, true);
  assert.equal(shown(), 900);
});

test('a good copy read back from storage is held only until it is half an hour old', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const scope = (await createLocalStorage(db.database)).account('https://example.com', 'one');
  let answer: Record<string, unknown> = { date: '2026-12-09', eaten: 500, balance: null };
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: null,
    get: async () => answer,
    post: async () => ({}),
  };
  let clock = 0;
  const spec = energySpec('2026-12-09');
  await new WorkoutResources(scope, connection, () => clock).load(spec);
  answer = { date: '2026-12-09', eaten: 0, balance: null, degraded: ['food'] };
  clock = 10 * 60_000;
  const soon = new WorkoutResources(scope, connection, () => clock);
  await soon.load(spec);
  assert.equal((soon.state(spec).data as { eaten?: number })?.eaten, 500, 'ten minutes old: held');
  clock = 45 * 60_000;
  const later = new WorkoutResources(scope, connection, () => clock);
  await later.load(spec);
  assert.equal((later.state(spec).data as { eaten?: number })?.eaten, 0, 'forty-five minutes old: not held');
});

test('a clock set back does not make a good copy outrank marked answers for longer', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const scope = (await createLocalStorage(db.database)).account('https://example.com', 'one');
  let answer: Record<string, unknown> = { date: '2026-12-09', eaten: 500, balance: null };
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: null,
    get: async () => answer,
    post: async () => ({}),
  };
  let clock = 3 * 3_600_000;
  const spec = energySpec('2026-12-09');
  const resources = new WorkoutResources(scope, connection, () => clock);
  await resources.load(spec);
  answer = { date: '2026-12-09', eaten: 800, balance: null, degraded: ['heart rate'] };
  clock -= 2 * 3_600_000;
  await resources.load(spec, true);
  assert.equal((resources.state(spec).data as { eaten?: number })?.eaten, 800);
});

test('holding the good copy clears a failed-read notice but keeps a could-not-save one', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = (await createLocalStorage(db.database)).account('https://example.com', 'one');
  let failSave = false;
  const scope = {
    ...storage,
    get: storage.get.bind(storage),
    keys: storage.keys?.bind(storage),
    remove: storage.remove.bind(storage),
    set: async (key: string, value: string) => {
      if (failSave && key.startsWith('workout-resource.v1:')) throw new Error('disk full');
      return storage.set(key, value);
    },
  } as typeof storage;
  let answer: Record<string, unknown> | Error = { date: '2026-12-09', eaten: 500, balance: null };
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: null,
    get: async () => {
      if (answer instanceof Error) throw answer;
      return answer;
    },
    post: async () => ({}),
  };
  let clock = 0;
  const spec = energySpec('2026-12-09');
  const marked = { date: '2026-12-09', eaten: 0, balance: null, degraded: ['food'] };

  // A failed read leaves "could not update"; a marked answer then proves the server is answering.
  // (Ordinary refreshes throughout: a pull-to-refresh clears any notice before it reads, for every view.)
  const one = new WorkoutResources(scope, connection, () => clock);
  await one.load(spec);
  answer = new Error('offline');
  clock += 6 * 60_000;
  await one.load(spec);
  assert.match(String(one.state(spec).error), /Could not update/);
  answer = marked;
  clock += 60_000;
  await one.load(spec);
  assert.equal((one.state(spec).data as { eaten?: number })?.eaten, 500);
  assert.equal(one.state(spec).error, null);

  // A good answer that could not be saved keeps saying so while a marked answer is set aside.
  failSave = true;
  answer = { date: '2026-12-09', eaten: 600, balance: null };
  clock += 6 * 60_000;
  await one.load(spec);
  assert.match(String(one.state(spec).error), /could not save/i);
  answer = marked;
  clock += 6 * 60_000;
  await one.load(spec);
  assert.equal((one.state(spec).data as { eaten?: number })?.eaten, 600);
  assert.match(String(one.state(spec).error), /could not save/i);
});


// Item 4 of #4707: 25 saved views opening together write and read in a few storage calls.
test('25 views loading at once make 1 setMany and at most 2 reads, and every view is saved', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = await createLocalStorage(db.database);
  const scope = storage.account('https://example.com', 'one');
  const calls = { get: 0, getMany: 0, set: 0, setMany: 0 };
  const counted = {
    ...scope,
    get: async (key: string) => (calls.get++, scope.get(key)),
    getMany: async (keys: string[]) => (calls.getMany++, scope.getMany!(keys)),
    set: async (key: string, value: string) => (calls.set++, scope.set(key, value)),
    setMany: async (entries: [string, string | null][]) => (calls.setMany++, scope.setMany!(entries)),
  };
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: null,
    get: async (path: string) => ({ value: path.length }),
    post: async () => ({}),
  };
  const specs = Array.from({ length: 25 }, (_, n) => ({
    path: `/api/made-up-view-${n}`,
    schema: z.object({ value: z.number() }),
  }));
  const resources = new WorkoutResources(counted, connection);
  await Promise.all(specs.map((spec) => resources.load(spec)));
  assert.equal(calls.setMany, 1, JSON.stringify(calls));
  assert.equal(calls.set, 0, JSON.stringify(calls));
  assert.ok(calls.get + calls.getMany <= 2, JSON.stringify(calls));
  for (const spec of specs) {
    assert.equal(resources.state(spec).data?.value, spec.path.length);
    assert.equal(resources.state(spec).error, null);
  }
  const rows = db.connection
    .prepare("SELECT count(*) AS n FROM local_values WHERE key LIKE 'workout-resource.v1:%made-up-view-%'")
    .get() as { n: number };
  assert.equal(rows.n, 25);
});

test('a saved view waiting in the write window is written when the app goes to the background', async (t) => {
  // The window's next-turn timer never fires here, so only the flush can write the row.
  t.mock.timers.enable({ apis: ['setTimeout', 'setImmediate'] });
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = await createLocalStorage(db.database);
  const scope = storage.account('https://example.com', 'one');
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: null,
    get: async () => ({ value: 7 }),
    post: async () => ({}),
  };
  const spec = { path: '/api/made-up-view', schema: z.object({ value: z.number() }) };
  const resources = new WorkoutResources(scope, connection);
  const loading = resources.load(spec);
  const count = () =>
    (
      db.connection
        .prepare("SELECT count(*) AS n FROM local_values WHERE key LIKE 'workout-resource.v1:%made-up-view%'")
        .get() as { n: number }
    ).n;
  const turns = async () => {
    for (let turn = 0; turn < 200; turn++) await Promise.resolve();
  };
  // Release the reads' next-turn timers one at a time, and stop as soon as the save is waiting.
  for (let turn = 0; turn < 500 && !resources['storage'].waiting(); turn++) {
    await turns();
    if (!resources['storage'].waiting()) t.mock.timers.tick(1);
  }
  assert.equal(resources['storage'].waiting(), 1);
  assert.equal(count(), 0);
  resources.flushWrites();
  await turns();
  assert.equal(count(), 1);
  await loading;
  assert.equal(resources.state(spec).data?.value, 7);
});
