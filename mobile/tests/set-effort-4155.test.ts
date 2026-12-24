// #4155: "how did it feel?" after every set. A set before the last keeps its own answer; the last
// set's answer is the lift's. A question left on As expected goes up as `default`, never `tapped`.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import {
  finishStaleWorkout,
  finishWorkout,
  mutationFor,
  readJournal,
  type WorkoutRecord,
} from '../src/features/workouts/logging/workout.ts';
import { WorkoutJournalStore } from '../src/features/workouts/logging/WorkoutJournalStore.ts';
import {
  EFFORT_PIP_MS,
  effortQuestionWindow,
  restEffortQuestion,
  summaryEffortQuestions,
  tappedSetEffort,
  unseenEffortQuestions,
} from '../src/features/workouts/logging/effort.ts';
import { workoutFlow } from '../src/features/workouts/logging/flow.ts';
import {
  AFTER_ANSWER_MS,
  createPipReporter,
  runPipAction,
} from '../src/features/workouts/pip/usePictureInPicture.ts';
import { LogExerciseUploadSchema } from '@trainingai/shared/workout/log-payload';
import { sqliteFixture } from './storage-fixture.ts';
import { loggingFixture, programId, exerciseId } from './logging-fixture.ts';

const partnerId = '10000000-0000-4000-8000-000000000044';
const tapped = (vsPlan: number) => ({ vsPlan, source: 'tapped' });
const left = { vsPlan: 0, source: 'default' };

async function setup(
  t: { after(fn: () => void): void },
  superset = false,
  [setCount, partnerSets] = [3, 2],
) {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = await createLocalStorage(db.database);
  const f = loggingFixture();
  const scope = storage.account(f.connection.origin, f.connection.userId);
  let now = Date.UTC(2026, 10, 20, 2, 0, 0);
  const controller = new WorkoutJournalStore(scope, f.connection, f.uuid, () => now);
  await controller.initialize();
  await controller.sync();
  const base = f.session.exercises[0];
  const session = superset
    ? {
        ...f.session,
        exercises: [
          { ...base, supersetGroup: 7, setCount },
          { ...base, id: partnerId, name: 'Seated row', supersetGroup: 7, setCount: partnerSets },
        ],
      }
    : { ...f.session, exercises: [{ ...base, setCount }] };
  const id = (await controller.start(session, programId, true))!;
  await controller.beginExercises(id);
  const workout = () => controller.getSnapshot().data.workouts.find((w) => w.id === id)!;
  const of = (x: string) => workout().exercises.find((e) => e.id === x)!;
  const sets = (x = exerciseId) => of(x).sets;
  /** Records the set the flow is on. */
  async function record() {
    const exercise = workoutFlow(workout()).exerciseId!;
    const set = of(exercise).sets.find((x) => x.completedAt === null)!;
    assert.equal(await controller.startSet(id, exercise, set.id), true);
    now += 30_000;
    assert.equal(await controller.recordSet(id, exercise, set.id), true);
    return { exercise, set: set.id };
  }
  /** The rest screen is on screen: what GuidedWorkoutScreen marks. */
  async function onScreen() {
    const asked = restEffortQuestion(workout());
    if (asked) await controller.showSetEffort(id, asked.exercise.id, asked.set.id);
    await controller.showEffort(id, unseenEffortQuestions(workout()));
  }
  const upload = (x = exerciseId, from: WorkoutRecord = workout()) => {
    const done = finishWorkout(from, now);
    const item = done.pending.find((p) => p.exerciseId === x)!;
    return LogExerciseUploadSchema.parse(mutationFor(done, item).payload);
  };
  return {
    ...f, id, scope, controller, workout, of, sets, record, onScreen, upload,
    now: () => now,
    wait: (ms: number) => (now += ms),
  };
}

test('every set is asked; only a tap is stored as tapped', async (t) => {
  const f = await setup(t);
  await f.record();
  assert.equal(restEffortQuestion(f.workout())?.set.id, f.sets()[0].id);
  await f.onScreen(); // left alone
  await f.record();
  assert.equal(restEffortQuestion(f.workout())?.set.id, f.sets()[1].id);
  await f.onScreen();
  assert.equal(await f.controller.answerSetEffort(f.id, exerciseId, f.sets()[1].id, 0), true);
  // Saved on the phone beside the set, before anything is sent.
  const stored = readJournal((await f.scope.get('workout-journal.v1'))!, f.connection);
  const [first, second] = stored.workouts[0].exercises[0].sets;
  assert.deepEqual([first.effort, first.effortShown, second.effort], [undefined, 'rest', 0]);
  await f.record();
  assert.equal(restEffortQuestion(f.workout()), null, 'the last set is asked on the summary alone');
  await f.onScreen();
  const payload = f.upload();
  assert.deepEqual(payload.setEfforts, [left, tapped(0), left]);
  assert.deepEqual(payload.effort, left);
});

test("the lift's one answer is the last set's, whatever the earlier sets said", async (t) => {
  const f = await setup(t);
  await f.record();
  await f.controller.answerSetEffort(f.id, exerciseId, f.sets()[0].id, 1);
  await f.record();
  await f.controller.answerSetEffort(f.id, exerciseId, f.sets()[1].id, 1);
  await f.record();
  await f.onScreen();
  assert.deepEqual(f.upload().effort, left, 'two sets tapped harder leave the lift as it was');
  await f.controller.answerEffort(f.id, exerciseId, -1);
  const payload = f.upload();
  assert.deepEqual(payload.effort, tapped(-1));
  assert.deepEqual(payload.setEfforts, [tapped(1), tapped(1), tapped(-1)]);
});

test('a set never asked is null, and a lift with no question uploads with no list at all', async (t) => {
  const f = await setup(t);
  await f.record();
  assert.equal(f.upload().setEfforts, undefined, 'never on screen: as before');
  await f.record();
  await f.onScreen();
  assert.deepEqual(f.upload().setEfforts, [null, left]);
});

test('an answer can change until the lift is done, and not after', async (t) => {
  const f = await setup(t);
  await f.record();
  const first = f.sets()[0].id;
  await f.controller.answerSetEffort(f.id, exerciseId, first, 1);
  await f.record();
  assert.equal(await f.controller.answerSetEffort(f.id, exerciseId, first, -1), true);
  assert.equal(await f.controller.answerSetEffort(f.id, exerciseId, f.sets()[2].id, 1), false, 'not recorded yet');
  // Editing the set's weight keeps its answer.
  await f.controller.updateSet(f.id, exerciseId, first, 'weight', '45');
  await f.record();
  assert.equal(await f.controller.answerSetEffort(f.id, exerciseId, first, 1), false, 'the lift is done');
  assert.equal(tappedSetEffort(f.of(exerciseId), f.sets()[0]), -1);
  const payload = f.upload();
  assert.equal(payload.weights[0], 45);
  assert.deepEqual(payload.setEfforts, [tapped(-1), null, null]);
});

test('a re-logged lift starts unasked; the first pass keeps its answers', async (t) => {
  const f = await setup(t);
  for (let i = 0; i < 3; i++) {
    await f.record();
    await f.onScreen();
  }
  await f.controller.answerEffort(f.id, exerciseId, 1);
  await f.controller.showSession(f.id);
  assert.equal(await f.controller.redoExercise(f.id, exerciseId), true);
  const clone = f.workout().exercises.at(-1)!;
  assert.ok(clone.sets.every((x) => x.effort === undefined && x.effortShown === undefined));
  assert.deepEqual(f.upload().setEfforts, [left, left, tapped(1)]);
});

test('a set left on the open rest of an abandoned workout stores nothing for it', async (t) => {
  const f = await setup(t);
  await f.record();
  await f.onScreen();
  await f.record();
  await f.onScreen();
  const done = finishStaleWorkout(f.workout());
  const item = done.pending.find((p) => p.exerciseId === exerciseId)!;
  assert.deepEqual(LogExerciseUploadSchema.parse(mutationFor(done, item).payload).setEfforts, [left, null]);
});

test('a workout saved by the older build opens, finishes and uploads with no per-set list', async (t) => {
  const f = await setup(t);
  for (let i = 0; i < 3; i++) await f.record();
  await f.controller.showEffort(f.id, unseenEffortQuestions(f.workout()));
  const raw = JSON.parse((await f.scope.get('workout-journal.v1'))!);
  for (const set of raw.workouts[0].exercises[0].sets) {
    delete set.effort;
    delete set.effortShown;
  }
  const old = readJournal(JSON.stringify(raw), f.connection).workouts[0];
  const payload = f.upload(exerciseId, old);
  assert.equal(payload.setEfforts, undefined);
  assert.deepEqual(payload.effort, left);
});

test('in a superset the question follows the set just recorded, and no lift is asked twice', async (t) => {
  const f = await setup(t, true);
  const order: string[] = [];
  for (let i = 0; i < 5; i++) {
    const done = await f.record();
    order.push(done.exercise);
    if (i < 4) {
      assert.equal(restEffortQuestion(f.workout())?.set.id, done.set, `rest ${i + 1}`);
      await f.onScreen();
    }
  }
  assert.deepEqual(order, [exerciseId, partnerId, exerciseId, partnerId, exerciseId]);
  // The partner finished first and was asked on its own rest, so the summary asks about one lift.
  assert.deepEqual(summaryEffortQuestions(f.workout(), exerciseId).map((x) => x.id), [exerciseId]);
  await f.onScreen();
  assert.deepEqual(f.upload(partnerId).setEfforts, [left, left]);
  assert.deepEqual(f.upload(partnerId).effort, left);
  assert.deepEqual(f.upload(exerciseId).setEfforts, [left, left, left]);
});

test('the floating window offers the answers after every set', async (t) => {
  const f = await setup(t);
  for (let i = 0; i < 2; i++) {
    const { set } = await f.record();
    const start = f.workout().rest!.startedAt;
    const sent: unknown[] = [];
    const reporter = createPipReporter(
      { setPhase: (_phase, status) => sent.push(status?.effortAsk) },
      () => start + 1_000,
      null,
      (exercise, asked) => void f.controller.showSetEffort(f.id, exercise, asked!),
      true,
    );
    reporter.update(f.workout());
    assert.deepEqual(sent, [{ until: start + EFFORT_PIP_MS, answer: 0 }]);
    assert.equal(effortQuestionWindow(f.workout(), start + EFFORT_PIP_MS), null);
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(f.sets()[i].effortShown, 'rest');
    if (i === 1) {
      runPipAction(f.workout(), f.controller, 'effortHarder', start + 2_000);
      await new Promise((resolve) => setTimeout(resolve, 10));
      assert.equal(f.sets()[1].effort, 1);
      assert.equal(effortQuestionWindow(f.workout(), start + 3_000), null);
      assert.equal(set, f.sets()[1].id);
    }
  }
});

test("a superset's window names the lift it asks about", async (t) => {
  const f = await setup(t, true);
  await f.record();
  const sent: { name?: string }[] = [];
  createPipReporter(
    { setPhase: (_phase, status) => sent.push(status!.effortAsk!) },
    () => f.workout().rest!.startedAt + 1_000,
  ).update(f.workout());
  assert.equal(sent[0].name, f.of(exerciseId).name);
});

test('the rest screen asks, marks what is on screen, and the set sheet can change it', () => {
  const screen = readFileSync(
    new URL('../src/features/workouts/screens/GuidedWorkoutScreen.tsx', import.meta.url),
    'utf8',
  );
  assert.match(screen, /restEffortQuestion\(workout\)/);
  assert.match(screen, /controller\.showSetEffort\(workout\.id, askedExerciseId, unseenSet\)/);
  assert.match(screen, /useSeenInView\(/);
  assert.equal(screen.match(/controller\.answerSetEffort\(/g)?.length, 2);
});

// The payloads the server's own test posts to the real route
// (lib/data/postgres/__tests__/set-effort-phone-payload-4155.test.ts). Made-up lifts and figures.
test('the upload payloads of sets edited, swapped away, added and re-logged are these', async (t) => {
  const payloadsOf = (workout: WorkoutRecord, now: number) => {
    const done = finishWorkout(workout, now);
    return done.pending
      .filter((x) => x.domain === 'workout_log')
      .map((x) => LogExerciseUploadSchema.parse(mutationFor(done, x).payload));
  };
  const edited = await setup(t);
  await edited.record();
  await edited.controller.answerSetEffort(edited.id, exerciseId, edited.sets()[0].id, 1);
  await edited.record();
  await edited.onScreen();
  await edited.controller.updateSet(edited.id, exerciseId, edited.sets()[0].id, 'weight', '45');
  await edited.record();
  await edited.onScreen();
  await edited.controller.answerEffort(edited.id, exerciseId, -1);

  const swapped = await setup(t);
  await swapped.record();
  await swapped.controller.answerSetEffort(swapped.id, exerciseId, swapped.sets()[0].id, 1);
  await swapped.record();
  await swapped.onScreen();
  assert.equal(
    await swapped.controller.swapExercise(swapped.id, exerciseId, {
      name: 'Made-up Press',
      muscles: ['chest'],
      mainMuscles: ['chest'],
      secondaryMuscles: [],
      equipment: [],
      instructions: null,
      exerciseType: 'weighted',
      estimated1rm: 60,
      lastReps: [],
      lastDate: null,
      lastWeights: [],
    }),
    true,
  );
  await swapped.record();
  await swapped.onScreen();

  const relogged = await setup(t);
  for (let i = 0; i < 3; i++) {
    await relogged.record();
    await relogged.onScreen();
  }
  await relogged.controller.showSession(relogged.id);
  await relogged.controller.redoExercise(relogged.id, exerciseId);
  await relogged.record();
  await relogged.controller.answerSetEffort(
    relogged.id,
    relogged.workout().exercises.at(-1)!.id,
    relogged.workout().exercises.at(-1)!.sets[0].id,
    1,
  );

  const built = JSON.parse(
    JSON.stringify({
      edited: payloadsOf(edited.workout(), edited.now()),
      swapped: payloadsOf(swapped.workout(), swapped.now()),
      relogged: payloadsOf(relogged.workout(), relogged.now()),
    }),
  ) as Record<string, { setEfforts?: unknown[] }[]>;
  assert.deepEqual(
    Object.fromEntries(Object.entries(built).map(([k, v]) => [k, v.map((p) => p.setEfforts)])),
    {
      edited: [[tapped(1), left, tapped(-1)]],
      // The replacement holds the one set left; the sets done before the swap keep their answers.
      swapped: [[left], [tapped(1), left]],
      relogged: [[left, left, left], [tapped(1)]],
    },
  );
  const golden = new URL('./fixtures/set-effort-payloads-4155.json', import.meta.url);
  if (!existsSync(golden)) writeFileSync(golden, `${JSON.stringify(built, null, 2)}\n`);
  assert.deepEqual(built, JSON.parse(readFileSync(golden, 'utf8')));
});

// #4155 review 2: a workout that is not to be asked (#5102's empty one) is turned off in one place.
test('the rest screen, the summary, the window and the set sheet all ask one function first', () => {
  const effort = readFileSync(
    new URL('../src/features/workouts/logging/effort.ts', import.meta.url),
    'utf8',
  );
  const bodyOf = (name: string) => effort.split(`export function ${name}(`)[1].split('\n}')[0];
  for (const name of ['effortQuestionExercises', 'restEffortQuestion', 'effortQuestionWindow']) {
    assert.match(bodyOf(name), /workoutAsksEffort\(workout\)/, name);
  }
  const screen = readFileSync(
    new URL('../src/features/workouts/screens/GuidedWorkoutScreen.tsx', import.meta.url),
    'utf8',
  );
  assert.match(screen, /workoutAsksEffort\(workout\) &&\s+editSet\.completedAt/);
});

// #4155 review 3: a one-set lift in a superset is asked on a rest between sets; saving the workout
// from the stale card with that rest open must not lose what was tapped there.
test('an answer tapped on the open rest survives finishing an abandoned workout', async (t) => {
  const f = await setup(t, true, [1, 3]);
  const { set } = await f.record();
  await f.onScreen();
  assert.equal(await f.controller.answerSetEffort(f.id, exerciseId, set, 1), true);
  const done = finishStaleWorkout(f.workout());
  const item = done.pending.find((p) => p.exerciseId === exerciseId)!;
  const payload = LogExerciseUploadSchema.parse(mutationFor(done, item).payload);
  assert.deepEqual([payload.effort, payload.setEfforts], [tapped(1), [tapped(1)]]);
});

// #4155 review 4: the buttons under the answers take their places at once.
test("a second quick tap after a window answer does not start the next set", async (t) => {
  const f = await setup(t);
  await f.record();
  const start = f.workout().rest!.startedAt;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
  runPipAction(f.workout(), f.controller, 'effortEasier', start + 2_000);
  await settle();
  runPipAction(f.workout(), f.controller, 'log', start + 2_200);
  await settle();
  assert.equal(f.workout().runningSet, null);
  runPipAction(f.workout(), f.controller, 'log', start + 2_000 + AFTER_ANSWER_MS);
  await settle();
  assert.equal(f.workout().runningSet?.setId, f.sets()[1].id);
});

test("a superset's window names the lift even where it is the one on the card", async (t) => {
  const f = await setup(t, true, [1, 3]);
  await f.record();
  await f.record();
  await f.record();
  const asked = restEffortQuestion(f.workout())!;
  const sent: { name?: string }[] = [];
  createPipReporter(
    { setPhase: (_phase, status) => sent.push(status!.effortAsk!) },
    () => f.workout().rest!.startedAt + 1_000,
  ).update(f.workout());
  assert.equal(workoutFlow(f.workout()).exerciseId, asked.exercise.id);
  assert.equal(sent[0].name, asked.exercise.name);
});

// #4155 review 2.1: the reporter runs on every workout change, so it marks only with the window open.
function reporting(f: Awaited<ReturnType<typeof setup>>) {
  return createPipReporter(
    { setPhase: () => {} },
    () => f.now(),
    null,
    (exercise, set) =>
      void (set === null
        ? f.controller.showEffort(f.id, [exercise])
        : f.controller.showSetEffort(f.id, exercise, set)),
  );
}
const settled = () => new Promise((resolve) => setTimeout(resolve, 10));

test('with the window closed and the question never in view, a set uploads as not asked', async (t) => {
  const f = await setup(t);
  const reporter = reporting(f);
  for (let i = 0; i < 3; i++) {
    await f.record();
    reporter.update(f.workout());
    await settled();
  }
  assert.deepEqual(
    f.sets().map((x) => x.effortShown),
    [undefined, undefined, undefined],
  );
  const payload = f.upload();
  assert.deepEqual([payload.setEfforts, payload.effort], [undefined, undefined]);
  // The summary's own question still marks the last set's.
  await f.controller.showEffort(f.id, unseenEffortQuestions(f.workout()));
  assert.deepEqual(f.upload().effort, left);
});

test("opening the window during a rest marks what it asks, the last set's too", async (t) => {
  const f = await setup(t);
  const reporter = reporting(f);
  await f.record();
  reporter.update(f.workout());
  reporter.setWindowOpen(true);
  await settled();
  assert.equal(f.sets()[0].effortShown, 'rest');
  reporter.setWindowOpen(false);
  await f.record();
  reporter.update(f.workout());
  await settled();
  assert.equal(f.sets()[1].effortShown, undefined);
  await f.record();
  reporter.update(f.workout());
  await settled();
  assert.equal(f.of(exerciseId).effortShown, false);
  reporter.setWindowOpen(true);
  await settled();
  assert.equal(f.of(exerciseId).effortShown, true);
});

// #4155 review 2.3: a mark that could not be saved leaves the set unmarked.
test('a failing save of the mark is tried on the next change, not on each reading', async (t) => {
  const f = await setup(t);
  await f.record();
  let tried = 0;
  const reporter = createPipReporter(
    { setPhase: () => {} },
    () => f.now(),
    null,
    () => void tried++,
    true,
  );
  reporter.update(f.workout());
  for (let i = 1; i < 4; i++) {
    f.wait(2_000);
    reporter.heartRate({ bpm: 100 + i } as never);
  }
  assert.equal(tried, 1);
  reporter.update({ ...f.workout() });
  assert.equal(tried, 2);
});
