import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { WorkoutJournalStore } from '../src/features/workouts/logging/WorkoutJournalStore.ts';
import { workoutStatusFor } from '../src/features/workouts/status/workout-status.ts';
import { loadLiftHistory } from '../src/features/workouts/data/lift-history.ts';
import { sqliteFixture } from './storage-fixture.ts';
import { loggingFixture } from './logging-fixture.ts';
import { CompleteWorkoutPayloadSchema } from '@trainingai/shared/workout/complete-payload';
import { LogExercisePayloadSchema } from '@trainingai/shared/workout/log-payload';
import {
  addLift,
  createEmptyWorkout,
  emptyJournal,
  finishWorkout,
  isNoProgram,
  mutationFor,
  openJournal,
  removeLift,
  withNextSet,
  type WorkoutRecord,
} from '../src/features/workouts/logging/workout.ts';
import { workoutFlow } from '../src/features/workouts/logging/flow.ts';
import {
  askEffort,
  effortQuestionExercises,
  effortQuestionWindow,
  restEffortQuestion,
  summaryEffortQuestions,
  unseenEffortQuestions,
  workoutAsksEffort,
} from '../src/features/workouts/logging/effort.ts';
import { exerciseRowLabel, setsRemain } from '../src/features/workouts/logging/logger-copy.ts';
import { buildCatalog, readSavedCatalog } from '../src/features/workouts/catalog.ts';
import { historySchema } from '../src/features/workouts/data/models.ts';
import { weightUnitOf } from '../src/features/workouts/logging/preferences.ts';
import { localRecap } from '../src/features/workouts/logging/local-recap.ts';
import { homeRecommendationModel } from '../src/features/home/data/recommendation-model.ts';
import { widgetSnapshot } from '../src/features/widgets/snapshot.ts';
import { programDays, trainingDays } from '../src/features/home/data/models.ts';

const identity = { origin: 'https://example.test', userId: 'user-1' };
const NOW = Date.UTC(2026, 11, 24, 2, 0, 0);
let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const row = {
  name: 'Made-up Row',
  muscles: ['lats'],
  mainMuscles: ['lats'],
  secondaryMuscles: [],
  equipment: ['cable'],
  instructions: null,
  exerciseType: 'weighted' as const,
};

function logFirstSet(workout: WorkoutRecord, weight: string, reps: string): WorkoutRecord {
  const exercise = workout.exercises[0];
  const logged = {
    ...workout,
    exercises: [
      {
        ...exercise,
        sets: exercise.sets.map((set, index) =>
          index === 0 ? { ...set, weight, reps, completedAt: NOW + 60_000 } : set,
        ),
      },
      ...workout.exercises.slice(1),
    ],
  };
  return withNextSet(logged, exercise.id, uuid);
}

const reopen = (workout: WorkoutRecord) =>
  openJournal(JSON.stringify({ ...emptyJournal(identity), workouts: [workout] }), identity, NOW + 120_000)
    .journal;

test('an empty workout starts with no plan and survives being reopened', () => {
  const workout = createEmptyWorkout('Australia/Brisbane', NOW, uuid);
  assert.equal(workout.sessionName, 'Workout');
  assert.equal(isNoProgram(workout), true);
  assert.deepEqual(workout.exercises, []);
  assert.equal(workoutFlow(workout).stage, 'review');
  const journal = reopen(workout);
  assert.equal(journal.setAside.length, 0);
  assert.deepEqual(journal.workouts, [workout]);
});

test('an added lift invents no weight or reps, and a bodyweight one starts with no load', () => {
  const workout = addLift(createEmptyWorkout(null, NOW, uuid), row, uuid);
  assert.deepEqual(
    workout.exercises[0].sets.map((set) => [set.weight, set.reps, set.planned, set.rpe]),
    [['', '', null, null]],
  );
  const body = addLift(workout, { ...row, name: 'Made-up Dip', exerciseType: 'bodyweight' }, uuid);
  assert.equal(body.exercises[1].sets[0].weight, '0');
  assert.equal(reopen(body).workouts.length, 1);
});

test('the next set opens on what was just logged, and no effort question is asked', () => {
  let workout = addLift(createEmptyWorkout(null, NOW, uuid), row, uuid);
  workout = logFirstSet(workout, '40', '9');
  assert.deepEqual(
    workout.exercises[0].sets.map((set) => [set.weight, set.reps, set.completedAt !== null]),
    [['40', '9', true], ['40', '9', false]],
  );
  assert.deepEqual(effortQuestionExercises(workout, workout.exercises[0].id), []);
  assert.equal(setsRemain(workout), false);
});

test('a lift can be removed until it has a logged set', () => {
  const added = addLift(createEmptyWorkout(null, NOW, uuid), row, uuid);
  const removed = removeLift(added, added.exercises[0].id);
  assert.deepEqual(removed.exercises, []);
  assert.equal(reopen(removed).workouts.length, 1);
  const logged = logFirstSet(added, '40', '9');
  assert.throws(() => removeLift(logged, logged.exercises[0].id), /cannot be removed/);
});

test('finishing needs a logged set, and the upload names no session and says it has no program', () => {
  const added = addLift(createEmptyWorkout(null, NOW, uuid), row, uuid);
  assert.throws(() => finishWorkout(added, NOW + 90_000), /at least one set/);
  const two = addLift(added, { ...row, name: 'Made-up Curl' }, uuid);
  const done = finishWorkout(logFirstSet(two, '40', '9'), NOW + 90_000);
  // The lift with nothing logged is not uploaded.
  assert.deepEqual(done.pending.map((item) => item.domain), ['workout_log', 'complete_workout']);
  const log = LogExercisePayloadSchema.parse(mutationFor(done, done.pending[0]).payload);
  assert.equal(log.noProgram, true);
  assert.equal(log.sessionId, undefined);
  assert.equal(log.sessionName, 'Workout');
  assert.deepEqual([log.weights, log.reps, log.progressionStyle, log.rpeValues], [[40], [9], undefined, undefined]);
  const finish = CompleteWorkoutPayloadSchema.parse(mutationFor(done, done.pending[1]).payload);
  assert.equal(finish.planGeneratedAt, null);
  assert.equal(reopen(done).setAside.length, 0);
});

test('a workout with a program still needs its session and at least one exercise', () => {
  const empty = createEmptyWorkout(null, NOW, uuid);
  for (const broken of [
    { ...empty, programId: uuid(), sessionId: uuid() },
    { ...empty, programId: uuid() },
  ]) {
    const journal = reopen(broken);
    assert.equal(journal.workouts.length, 0);
    assert.equal(journal.setAside.length, 1);
  }
});

test('the phone starts one, stays on its list as lifts are added, logs a set and finishes', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = await createLocalStorage(db.database);
  const f = loggingFixture();
  f.connection.post = async () => {
    throw new Error('offline');
  };
  const scope = storage.account(f.connection.origin, f.connection.userId);
  let now = NOW;
  const store = new WorkoutJournalStore(scope, f.connection, f.uuid, () => now);
  await store.initialize();
  const id = (await store.startEmpty())!;
  assert.equal(await store.startEmpty(), id);
  const active = () => store.getSnapshot().data.workouts[0];
  const lift = row;
  await store.addLift(id, lift);
  await store.addLift(id, { ...lift, name: 'Made-up Curl' });
  assert.equal(workoutFlow(active()).stage, 'review');
  assert.equal(workoutStatusFor(active())?.label, 'Pick a lift');
  const [first, second] = active().exercises;
  await store.chooseExercise(id, first.id);
  assert.equal(active().warmupEndedAt, null);
  assert.equal(workoutFlow(active()).stage, 'exercise');
  const set = active().exercises[0].sets[0];
  await store.updateSet(id, first.id, set.id, 'weight', '40');
  await store.updateSet(id, first.id, set.id, 'reps', '9');
  await store.startSet(id, first.id, set.id);
  now += 30_000;
  await store.recordSet(id, first.id, set.id);
  assert.equal(active().exercises[0].sets.length, 2);
  await store.showSession(id);
  await store.removeLift(id, second.id);
  assert.equal(active().exercises.length, 1);
  assert.equal(await store.finish(id), true);
  assert.equal(active().status, 'completed');
  assert.deepEqual(active().pending.map((item) => item.domain), ['workout_log', 'complete_workout']);
});

test('a history read that never answers does not hold up an added lift', async () => {
  const resources = {
    load: () => new Promise<void>(() => {}),
    state: () => ({ data: null }),
  } as unknown as NonNullable<Parameters<typeof loadLiftHistory>[0]>;
  assert.deepEqual(await loadLiftHistory(resources, row.name, 5), {
    estimated1rm: null,
    lastReps: [],
    lastWeights: [],
    lastDate: null,
    normal: null,
  });
});

test('the phone’s recap compares an empty workout with no other', () => {
  const done = (minutes: number, daysAgo: number) => {
    const workout = logFirstSet(addLift(createEmptyWorkout(null, NOW - daysAgo * 86_400_000, uuid), row, uuid), '40', '9');
    return { ...workout, status: 'completed' as const, completedAt: workout.startedAt + minutes * 60_000 };
  };
  const current = done(90, 0);
  const earlier = [done(20, 1), done(20, 2), done(20, 3), done(20, 4)];
  assert.equal(localRecap(current, [current, ...earlier]), localRecap(current, [current]));
});

test('a phone offers an empty workout only once a server has said it keeps one apart', () => {
  const next = { isRestDay: false, reason: 'No active program configured' };
  const build = (meta: object) => buildCatalog(meta, next, {}, identity, NOW);
  const none = { exercises: [], sessions: [] };
  assert.equal(build(none).emptyWorkouts, undefined);
  const told = build({ ...none, emptyWorkouts: true });
  assert.equal(told.emptyWorkouts, true);
  // Remembered for offline use.
  assert.equal(readSavedCatalog(JSON.stringify(told), identity)?.emptyWorkouts, true);
  assert.equal(readSavedCatalog(JSON.stringify({ ...told, emptyWorkouts: 'yes' }), identity)?.emptyWorkouts, undefined);
});

test('no planned number is read from an empty workout, and it is still what was done last', async () => {
  const entry = (date: string, weight: number, noProgram: boolean) => ({
    date, sessionName: 'Workout', sets: 1, weightKg: [weight], reps: [5],
    estimated1rm: weight + 10, volume: null, isDeload: false, rpeDelta: null, noProgram,
  });
  const history = historySchema.parse({
    exerciseType: 'weighted',
    entries: [entry('2026/12/20', 100, true), entry('2026/12/10', 60, false)],
  });
  const resources = {
    load: async () => {},
    state: () => ({ data: history }),
  } as unknown as NonNullable<Parameters<typeof loadLiftHistory>[0]>;
  const read = await loadLiftHistory(resources, row.name);
  assert.equal(read.estimated1rm, 70);
  assert.deepEqual(read.normal?.weightKg, [60]);
  assert.deepEqual(read.lastWeights, [100]);
  assert.equal(read.lastDate, '2026-12-20');
});

test('a lift kept in pounds is in pounds on the list too', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = await createLocalStorage(db.database);
  const f = loggingFixture();
  const store = new WorkoutJournalStore(
    storage.account(f.connection.origin, f.connection.userId), f.connection, f.uuid, () => NOW,
  );
  await store.initialize();
  const first = (await store.startEmpty())!;
  await store.addLift(first, row);
  const added = () => store.getSnapshot().data.workouts.at(-1)!.exercises.at(-1)!;
  await store.setWeightUnit(first, added().id, 'lb');
  await store.removeLift(first, added().id);
  await store.addLift(first, row);
  assert.equal(added().weightUnit, 'lb');
  // The list and the history sheet look the unit up by the lift's id.
  assert.equal(weightUnitOf(store.getSnapshot().data.preferences.units, added().id), 'lb');
});

test('a lift with nothing logged says so, not “0 sets”', () => {
  const read = (file: string) => readFileSync(new URL(`../src/features/workouts/components/${file}.tsx`, import.meta.url), 'utf8');
  assert.match(read('EmptyWorkoutHub'), /zeroSetsLabel="Nothing logged yet"/);
  assert.match(read('SessionExerciseList'), /exercise\.setCount === 0 && zeroSetsLabel/);
});

async function emptyStore(t: { after(fn: () => unknown): void }) {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = await createLocalStorage(db.database);
  const f = loggingFixture();
  const store = new WorkoutJournalStore(
    storage.account(f.connection.origin, f.connection.userId), f.connection, f.uuid, () => NOW,
  );
  await store.initialize();
  const id = (await store.startEmpty())!;
  const lift = () => store.getSnapshot().data.workouts.at(-1)!.exercises.find((x) => !x.retired)!;
  return { store, id, lift };
}

test('a swap in an empty workout invents no weight or reps', async (t) => {
  const { store, id, lift } = await emptyStore(t);
  await store.addLift(id, row);
  // A lift never done, one with history, and a bodyweight one.
  const swaps = [
    { ...row, name: 'Made-up Press', estimated1rm: null, lastReps: [], lastDate: null, lastWeights: [] },
    { ...row, name: 'Made-up Pull', estimated1rm: 100, lastReps: [5], lastDate: '2026-12-20', lastWeights: [90] },
    { ...row, name: 'Made-up Dip', exerciseType: 'bodyweight' as const, estimated1rm: null, lastReps: [], lastDate: null, lastWeights: [] },
  ];
  for (const [alternative, weight] of swaps.map((x, i) => [x, i === 2 ? '0' : ''] as const)) {
    await store.swapExercise(id, lift().id, alternative);
    assert.equal(lift().name, alternative.name);
    assert.deepEqual(
      lift().sets.map((set) => [set.weight, set.reps, set.plannedWeight ?? null]),
      [[weight, '', null]],
      alternative.name,
    );
  }
});

test('changing the unit on a blank set invents no weight', async (t) => {
  const { store, id, lift } = await emptyStore(t);
  await store.addLift(id, row);
  await store.setWeightUnit(id, lift().id, 'lb');
  assert.equal(lift().sets[0].weight, '');
  await store.setWeightUnit(id, lift().id, 'kg');
  assert.equal(lift().sets[0].weight, '');
});

test('Home and the widget show an empty workout under way when there is no program', () => {
  const input = {
    catalog: null, catalogLoading: false, trained: [], restChoice: undefined,
    mood: {}, moodFailed: false, today: '2026-12-24',
    active: { id: 'w1', sessionName: 'Workout' },
  };
  const model = homeRecommendationModel(input);
  assert.ok(model.kind === 'session');
  assert.deepEqual(
    [model.eyebrow, model.name, model.action, model.activeId, model.session, model.facts],
    ['Workout in progress', 'Workout', 'resume', 'w1', null, []],
  );
  const widget = widgetSnapshot({
    user: 'u', date: input.today, now: new Date(NOW), timezone: 'Australia/Brisbane',
    scores: null, battery: null, recommendation: model, energy: null, budget: null, water: null,
  }).next;
  assert.deepEqual(widget, {
    eyebrow: 'Workout in progress', name: 'Workout', meta: '', sessionId: null, startable: false, restDay: false,
  });
  // Nothing under way and no program still says to choose one.
  assert.equal(homeRecommendationModel({ ...input, active: undefined }).kind, 'none');
  // The card draws Resume without a program session behind it.
  const card = readFileSync(new URL('../src/features/home/components/HomeRecommendation.tsx', import.meta.url), 'utf8');
  assert.match(card, /onResume\(model\.activeId!\)[^\n]*\n\s*\) : !session \? null/);
});

test('an empty workout is a training day and never marks a program session named “Workout”', () => {
  const day = '2026-12-24';
  const empty = { id: 'e', date: day, sessionName: 'Workout', status: 'completed', programId: null };
  const days = trainingDays([{ '2026/12/24': ['Workout'] }], [empty]);
  assert.deepEqual(days[day], ['Workout']);
  const matched = programDays(days, [empty]);
  assert.deepEqual(matched[day], []);
  // A program workout of the same name done that day still counts as that session.
  const program = { ...empty, id: 'p', programId: 'program' };
  assert.equal(programDays(days, [empty, program]), days);
  assert.equal(programDays(days, [program]), days);
  // Home's card, its week strip and the widget read the matched names.
  const read = (file: string) => readFileSync(new URL(`../src/features/${file}`, import.meta.url), 'utf8');
  assert.match(read('home/screens/HomeScreen.tsx'), /trained=\{matched\[today\]/);
  assert.match(read('home/components/HomeTrainingSummary.tsx'), /matched\[day\.date\]\?\.includes\(session\.name\)/);
  assert.match(read('widgets/build-snapshot.ts'), /programDays\(trainingDays\(/);
});

test('a screen reader hears how many sets an empty workout’s lift has, not “completed”', () => {
  assert.equal(exerciseRowLabel('Made-up Row', true, 1), 'Made-up Row, 1 set logged');
  assert.equal(exerciseRowLabel('Made-up Row', true, 3), 'Made-up Row, 3 sets logged');
  assert.equal(exerciseRowLabel('Made-up Row', false, 0), 'Made-up Row');
  // A program's lift is as before.
  assert.equal(exerciseRowLabel('Made-up Row', true, null), 'Made-up Row, completed');
  const read = (file: string) => readFileSync(new URL(`../src/features/workouts/components/${file}.tsx`, import.meta.url), 'utf8');
  assert.match(read('SessionExerciseList'), /accessibilityLabel=\{exerciseRowLabel\([^}]*openEnded \? exercise\.setCount : null\)\}/);
  assert.match(read('EmptyWorkoutHub'), /^\s*openEnded$/m);
});

/**
 * An empty workout with one logged set, resting, as the real store leaves it. `asProgram` is the same
 * record with a program behind it, which shows the state is one that would be asked about.
 */
async function resting(t: { after(fn: () => unknown): void }) {
  const { store, id, lift } = await emptyStore(t);
  await store.addLift(id, row);
  await store.chooseExercise(id, lift().id);
  const set = lift().sets[0];
  await store.updateSet(id, lift().id, set.id, 'weight', '40');
  await store.updateSet(id, lift().id, set.id, 'reps', '9');
  await store.startSet(id, lift().id, set.id);
  await store.recordSet(id, lift().id, set.id);
  const workout = () => store.getSnapshot().data.workouts.at(-1)!;
  const asProgram = (value: WorkoutRecord) => ({ ...value, programId: 'program' });
  assert.ok(workout().rest, 'resting');
  return { store, id, lift, workout, asProgram, setId: set.id };
}

/** The same workout on the lift's summary, with only what was logged on it. */
function onSummary(workout: WorkoutRecord): WorkoutRecord {
  const exercise = workout.exercises[0];
  return {
    ...workout,
    rest: { ...workout.rest!, lastSet: true },
    flow: { stage: 'summary', exerciseId: exercise.id },
    exercises: [{ ...exercise, sets: exercise.sets.filter((set) => set.completedAt !== null) }],
  };
}

test('an empty workout’s rest screen asks nothing about how a set felt', async (t) => {
  const { workout, asProgram } = await resting(t);
  assert.ok(restEffortQuestion(asProgram(workout())));
  assert.equal(restEffortQuestion(workout()), null);
});

test('its edit sheet offers no answer for a logged set', async (t) => {
  const { workout, asProgram } = await resting(t);
  assert.equal(workoutAsksEffort(asProgram(workout())), true);
  assert.equal(workoutAsksEffort(workout()), false);
  const screen = readFileSync(new URL('../src/features/workouts/screens/GuidedWorkoutScreen.tsx', import.meta.url), 'utf8');
  assert.match(screen, /\{workoutAsksEffort\(workout\) &&\s+editSet\.completedAt !== null/);
});

test('its summary asks nothing', async (t) => {
  const { workout, asProgram } = await resting(t);
  const summary = onSummary(workout());
  const id = summary.exercises[0].id;
  assert.equal(summaryEffortQuestions(asProgram(summary), id).length, 1);
  assert.deepEqual(summaryEffortQuestions(summary, id), []);
  assert.deepEqual(unseenEffortQuestions(summary), []);
  assert.equal(askEffort(summary, id), summary);
});

test('its floating window offers no answers', async (t) => {
  const { workout, asProgram } = await resting(t);
  for (const value of [workout(), onSummary(workout())]) {
    assert.ok(effortQuestionWindow(asProgram(value), NOW), 'a program workout is offered them');
    assert.equal(effortQuestionWindow(value, NOW), null);
  }
});

test('its upload carries no effort answers', async (t) => {
  const { store, id, lift, workout } = await resting(t);
  // What the screen marks as it shows a question: only a question that exists is marked.
  const asked = restEffortQuestion(workout());
  if (asked) await store.showSetEffort(id, asked.exercise.id, asked.set.id);
  await store.showSession(id);
  assert.equal(await store.finish(id), true);
  assert.equal(workout().exercises[0].id, lift().id);
  const item = workout().pending.find((x) => x.domain === 'workout_log')!;
  const payload = JSON.stringify(mutationFor(workout(), item).payload);
  assert.doesNotMatch(payload, /"(effort|setEfforts|effortVsPlan)"/);
});

test('a swap in an empty workout leaves the new set blank, with no answer on it', async (t) => {
  const { store, id, lift } = await resting(t);
  await store.swapExercise(id, lift().id, {
    ...row, name: 'Made-up Press', estimated1rm: 100, lastReps: [5], lastDate: '2026-12-20', lastWeights: [90],
  });
  assert.deepEqual(
    lift().sets.map((set) => [set.weight, set.reps, set.effort, set.effortShown, set.completedAt]),
    [['', '', undefined, undefined, null]],
  );
});
