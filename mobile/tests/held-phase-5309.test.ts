// #5309: an automatic program counts a workout from its first set, so mid-workout the server answers with
// the next phase. While this phone holds that workout, the session's card, its screen and Home's card
// show what it was started with. The real three, the real hook and a real journal; made-up phases.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { buildCatalog, type SessionPreview } from '../src/features/workouts/catalog.ts';
import { WorkoutJournalStore } from '../src/features/workouts/logging/WorkoutJournalStore.ts';
import { sqliteFixture } from './storage-fixture.ts';
import { loggingFixture, programId, exerciseId } from './logging-fixture.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';

const card = here('../../src/features/workouts/components/SessionSelectionCard.tsx');
const screen = here('../../src/features/workouts/screens/SessionScreen.tsx');
const home = here('../../src/features/home/components/HomeRecommendation.tsx');
const hook = here('../../src/features/workouts/components/useStartedWith.ts');
const stubs = here('./held-phase-stubs-5309.ts');
const UI = ['../../../shared/ui', '../../../shared/theme/ThemeProvider'];
const dom = await loadDom([
  { from: card, to: stubs, specifiers: [...UI, '../data/useWorkoutView', './SessionGlyph', './RecoveryRow', './StartWorkoutCard'] },
  {
    from: screen,
    to: stubs,
    specifiers: [...UI, '../WorkoutProvider', '../logging/WorkoutJournalProvider', '../components/ExercisePreviewCard',
      '../components/StartWorkoutCard', '../components/SessionExerciseList', '../components/WorkoutLayout',
      '../components/PrescriptionControls', '../components/ExerciseHistory', '../data/useSessionPreparation',
      '../data/WorkoutDataProvider', '../../coach/components/LiftCoachMenu', '../../account/components/SignIn',
      '../../home/data/useBreakChoice'],
  },
  {
    from: home,
    to: stubs,
    specifiers: [...UI, '../../../shared/ui/Pressable', './DeloadStrip', './ChangeTodayButton', '../data/HomeProvider',
      '../data/useAfterBreak', '../../workouts/WorkoutProvider', '../../workouts/data/WorkoutDataProvider',
      '../../workouts/logging/WorkoutJournalProvider', '../../health/data/HealthDataProvider',
      '../../../shared/theme/accent-heading', '../../workouts/components/SessionGlyph', '../../../core/reporting/index.ts'],
  },
  { from: hook, to: stubs, specifiers: ['../logging/WorkoutJournalProvider'] },
]);
const { world } = await import('./fixtures/held-phase-stubs-5309.ts');
const { SessionSelectionCard } = await import(card);
const { SessionScreen } = await import(screen);
const { HomeRecommendation } = await import(home);

/** What the server answers for the session: a phase and its sets, or no phase at all. */
function answer(phase: string | null, percent: number, reps: number, count = 2) {
  const f = loggingFixture();
  const response = Object.values(f.all.perSession)[0] as any;
  response.phaseStatus = phase ? { phase: { name: phase } } : null;
  response.exercises[0].defaultSets = count;
  response.exercises[0].progressionStyle = Array.from({ length: count }, () => ({ pct: percent, reps, restSec: 90, useFor1rm: true }));
  const catalog = buildCatalog(f.meta, f.next, f.all, f.reader);
  catalog.program!.phaseMode = 'automatic';
  return { f, catalog, session: catalog.program!.sessions[0] };
}
const atStart = answer('Build', 70, 8);
const afterFirstSet = answer('Deload', 40, 5);
const reps = (session: SessionPreview | undefined) => session?.exercises[0].sets.map((set) => set.reps);

async function phone(t: { after(fn: () => unknown): void }) {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  // A held screen keeps a timer for the moment the workout goes stale; unmounting clears it.
  t.after(() => dom.act(async () => dom.root.render(null)));
  const storage = await createLocalStorage(db.database);
  const { f } = atStart;
  const open = async (now = Date.now()) => {
    const journal = new WorkoutJournalStore(
      storage.account(f.connection.origin, f.connection.userId), f.connection, f.uuid, () => now,
    );
    await journal.initialize();
    world.journal = journal;
    return journal;
  };
  const start = async (session: SessionPreview) => (await world.journal.start(session, programId, true, {}))!;
  const held = () => world.journal.getSnapshot().data.workouts.find((w) => w.status === 'active');
  return { open, start, held };
}
async function logOneSet(id: string) {
  await world.journal.beginExercises(id);
  const [first] = world.journal.getSnapshot().data.workouts.find((w) => w.id === id)!.exercises[0].sets;
  await world.journal.startSet(id, exerciseId, first.id);
  await world.journal.recordSet(id, exerciseId, first.id);
}

const text = () => document.getElementById('root')!.textContent ?? '';
async function draw(element: unknown) {
  await dom.act(async () => dom.root.render(dom.h('div', { key: Math.random() }, element)));
  return text();
}
/** The phase each of the three shows for a server answer. */
async function shown(server = afterFirstSet) {
  world.catalog = server.catalog;
  world.served = server.session;
  const phase = (drawn: string) => ['Build', 'Deload'].filter((name) => drawn.includes(name)).join('+');
  const tab = phase(await draw(dom.h(SessionSelectionCard, {
    session: server.session, catalog: server.catalog, timezone: 'Australia/Brisbane', openWorkout() {}, openSession() {},
  })));
  const fromCard = world.started;
  const sessionScreen = phase(await draw(dom.h(SessionScreen, {
    sessionId: server.session.id, openAccount() {}, openWorkout() {}, closeSession() {},
  })));
  const homeCard = phase(await draw(dom.h(HomeRecommendation, {
    trained: [], onStart() {}, onResume() {}, onReadiness() {}, openPrograms() {}, openExplanation() {},
  })));
  return { tab, sessionScreen, homeCard, fromCard };
}
const all = (phase: string) => ({ tab: phase, sessionScreen: phase, homeCard: phase });
const phases = ({ fromCard: _, ...rest }: Awaited<ReturnType<typeof shown>>) => rest;

test('mid-workout, after the upload refreshes the views and on a return to the app: the start\'s phase and sets', async (t) => {
  const p = await phone(t);
  await p.open();
  assert.deepEqual(phases(await shown(atStart)), all('Build'));
  await logOneSet(await p.start(atStart.session));
  for (let read = 0; read < 2; read++) {
    const drawn = await shown();
    assert.deepEqual(phases(drawn), all('Build'));
    assert.deepEqual(reps(drawn.fromCard), [8, 8]);
    assert.deepEqual(reps(world.started), [8, 8]);
    assert.deepEqual(world.listed[0].sets.map((set) => set.percent), [70, 70]);
  }
});

test('an app restart mid-workout keeps it', async (t) => {
  const p = await phone(t);
  await p.open();
  await logOneSet(await p.start(atStart.session));
  await p.open();
  assert.deepEqual(phases(await shown()), all('Build'));
  assert.deepEqual(reps(world.started), [8, 8]);
});

test('another session\'s card shows the server\'s answer', async (t) => {
  const p = await phone(t);
  await p.open();
  await logOneSet(await p.start(atStart.session));
  const other = { ...afterFirstSet.session, id: '10000000-0000-4000-8000-000000000099', name: 'Lower body' };
  const drawn = await draw(dom.h(SessionSelectionCard, {
    session: other, catalog: afterFirstSet.catalog, timezone: 'Australia/Brisbane', openWorkout() {}, openSession() {},
  }));
  assert.ok(drawn.includes('Deload') && !drawn.includes('Build'), drawn);
  assert.equal(world.started, other);
});

test('discarded: the server\'s answer is back, and the next Start stores the phase it showed', async (t) => {
  const p = await phone(t);
  await p.open();
  const id = await p.start(atStart.session);
  await logOneSet(id);
  await world.journal.discard(id);
  const drawn = await shown();
  assert.deepEqual(phases(drawn), all('Deload'));
  await p.start(drawn.fromCard!);
  assert.equal(p.held()!.phaseDetail, 'Deload');
  assert.deepEqual(phases(await shown()), all('Deload'));
});

test('a workout left over four hours ago does not hold the phase', async (t) => {
  const p = await phone(t);
  await p.open(Date.now() - 5 * 3_600_000);
  await logOneSet(await p.start(atStart.session));
  assert.deepEqual(phases(await shown()), all('Deload'));
});

test('a copy with no phase shows the server\'s answer, never a blank', async (t) => {
  const p = await phone(t);
  await p.open();
  await logOneSet(await p.start(answer(null, 70, 8).session));
  assert.equal(p.held()!.phaseDetail, null);
  assert.deepEqual(phases(await shown()), all('Deload'));
});

test('a program that is not automatic is left alone', async (t) => {
  const p = await phone(t);
  await p.open();
  await logOneSet(await p.start(atStart.session));
  const manual = answer('Deload', 40, 5);
  manual.catalog.program!.phaseMode = 'manual';
  assert.deepEqual(phases(await shown(manual)), all('Deload'));
});

/** The lift's row on the session screen, and its sheet. */
async function liftShown(server: ReturnType<typeof answer>) {
  world.catalog = server.catalog;
  world.served = server.session;
  await draw(dom.h(SessionScreen, { sessionId: server.session.id, openAccount() {}, openWorkout() {}, closeSession() {} }));
  const [row] = world.listed;
  await dom.act(async () => world.open(row));
  return { row, sheet: world.sheet!, text: text() };
}
const alternative = (name: string) => ({
  name, muscles: ['chest'], mainMuscles: ['chest'], secondaryMuscles: [], equipment: [], instructions: null,
  exerciseType: 'weighted' as const, estimated1rm: 60, lastReps: [], lastDate: null, lastWeights: [],
});

test('a lift swapped part-way keeps its logged sets on the screen, after a second swap too', async (t) => {
  const p = await phone(t);
  await p.open();
  const four = answer('Build', 70, 8, 4);
  const id = await p.start(four.session);
  const record = async () => {
    await world.journal.beginExercises(id);
    const next = p.held()!.exercises.find((e) => e.id === exerciseId)!.sets.find((set) => !set.completedAt)!;
    await world.journal.startSet(id, exerciseId, next.id);
    await world.journal.recordSet(id, exerciseId, next.id);
  };
  const expectFour = async (name: string) => {
    const { row, sheet } = await liftShown(four);
    for (const lift of [row, sheet]) {
      assert.equal(lift.name, name);
      assert.equal(lift.setCount, 4);
      assert.equal(lift.sets.length, 4);
    }
  };
  await record();
  await record();
  await world.journal.swapExercise(id, exerciseId, alternative('Made-up Press'));
  assert.equal(p.held()!.exercises.find((e) => e.id === exerciseId)!.sets.length, 2);
  await expectFour('Made-up Press');
  await record();
  await world.journal.swapExercise(id, exerciseId, alternative('Made-up Dip'));
  await expectFour('Made-up Dip');
});

test('the sheet offers no full-loads switch while the workout holds the screen', async (t) => {
  const p = await phone(t);
  await p.open();
  const eased = answer('Build', 70, 8);
  const lift = eased.session.exercises[0];
  lift.deloaded = true;
  lift.preDeloadStyle = lift.sets;
  assert.match((await liftShown(eased)).text, /Use full loads for this exercise/);
  await logOneSet(await p.start(eased.session));
  assert.doesNotMatch((await liftShown(eased)).text, /full loads|deload loads/i);
});
