import assert from 'node:assert/strict';
import { test, after, afterEach, beforeEach, mock } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4874 item 2: friends' and trainees' figures are held in memory only, and are dropped on leaving, so a repeat visit
// reads again and never paints the last visit's figures first. The data layer runs for real (as in #4834).
const stubs = here('./trials-revisit-stubs-4874.ts');
const src = (f: string) => here(`../../src/features/${f}`);
const UI = '../../../shared/ui';
const base = [UI, '../../../shared/theme/ThemeProvider', '../../workouts/WorkoutProvider', '../data/useTrials'];
const dom = await loadDom([
  { from: src('trials/screens/ProgramsSentTrialScreen.tsx'), to: stubs, specifiers: [...base, '../components/TrialOff'] },
  { from: src('trials/screens/TraineePipelineTrialScreen.tsx'), to: stubs, specifiers: [...base, '../components/TrialOff', '../components/InlineRetry'] },
  { from: src('trials/components/LiftTarget.tsx'), to: stubs, specifiers: [UI, '../../../shared/theme/ThemeProvider'] },
  { from: src('trials/components/FriendCompareSections.tsx'), to: stubs, specifiers: [UI, '../../../shared/theme/ThemeProvider', '../../workouts/WorkoutProvider', './InlineRetry'] },
  { from: src('trials/components/CompareLiftsTab.tsx'), to: stubs, specifiers: [UI, '../../../shared/theme/ThemeProvider', '../../workouts/WorkoutProvider', '../../workouts/logging/WorkoutJournalProvider', './InlineRetry'] },
  { from: src('workouts/data/WorkoutDataProvider.tsx'), to: stubs, specifiers: ['../../account/AccountProvider', '../../../core/storage/StorageProvider', '../WorkoutProvider', 'expo-crypto', '../../../core/sync/resume'] },
]);
const { WorkoutResources } = await import('../src/features/workouts/data/WorkoutResources.ts');
const { WorkoutResourcesProvider } = await import('../src/features/workouts/data/WorkoutDataProvider.tsx');
const { ProgramsSentTrialScreen } = await import('../src/features/trials/screens/ProgramsSentTrialScreen.tsx');
const { TraineePipelineTrialScreen } = await import('../src/features/trials/screens/TraineePipelineTrialScreen.tsx');
const { LiftTarget } = await import('../src/features/trials/components/LiftTarget.tsx');
const { TogetherDays } = await import('../src/features/trials/components/FriendCompareSections.tsx');
const { CompareLiftsTab } = await import('../src/features/trials/components/CompareLiftsTab.tsx');
const { ctl } = await import('./fixtures/trials-revisit-stubs-4874.ts');

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ME = U(1), FRIEND = U(2), SQ = U(901);
// Local midday of the fixture day (#4855); never setTimeout.
const NOW = new Date(2026, 11, 16, 12, 0, 0).getTime();
// Held before every test, not once: the reset after each test would otherwise leave later tests on the wall clock.
beforeEach(() => mock.timers.enable({ apis: ['Date'], now: NOW }));
afterEach(() => mock.timers.reset());
after(async () => { await dom.act(async () => dom.root.render(null)); });

const rel = (over: object) => ({ id: U(300), trainerId: ME, traineeId: FRIEND, status: 'accepted', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', otherUser: { id: FRIEND, displayName: 'Sam Test', name: null, avatar: null }, ...over });
const friendship = { id: U(400), requesterId: ME, addresseeId: FRIEND, status: 'accepted', createdAt: 'x', updatedAt: 'x', otherUser: { id: FRIEND, displayName: 'Sam Test', name: 'Sam Test', avatar: null, friendCode: null, equippedTitle: null } };

function world() {
  const held = new Map<string, (v: unknown) => void>();
  const answers: Record<string, unknown> = {};
  const hold = new Set<string>();
  const disk = new Map<string, string>();
  const storage = {
    get: async (k: string) => disk.get(k) ?? null,
    set: async (k: string, v: string) => void disk.set(k, v),
    remove: async (k: string) => void disk.delete(k),
    keys: async (prefix: string) => [...disk.keys()].filter((k) => k.startsWith(prefix)),
  };
  const connection: any = {
    origin: 'https://x.test', userId: ME, timezone: 'UTC',
    get: (path: string) => {
      if (hold.has(path)) return new Promise((resolve) => held.set(path, resolve));
      if (path in answers) return Promise.resolve(answers[path]);
      return Promise.reject(new Error('no answer ' + path));
    },
    post: async () => { throw new Error('offline'); },
  };
  const res = new WorkoutResources(storage as any, connection, () => Date.now(), () => U(777));
  return { held, hold, answers, disk, res };
}
const doc = () => (globalThis as any).document as Document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const settle = () => dom.act(async () => dom.wait(30));
const show = (w: ReturnType<typeof world>, node: unknown) =>
  dom.act(async () => dom.root.render(dom.h(WorkoutResourcesProvider as any, { resources: w.res }, node as any)));
const hide = (w: ReturnType<typeof world>) => show(w, null);

/** Visit once with `first` figures, leave, then return with the answer held back: the first figures must not show. */
async function revisit(w: ReturnType<typeof world>, node: () => unknown, figurePath: string, answerFirst: unknown, firstFigure: RegExp, answerSecond: unknown, secondFigure: RegExp) {
  w.answers[figurePath] = answerFirst;
  await show(w, node()); await settle();
  assert.match(text(), firstFigure, 'the first visit shows its figures');
  await hide(w); await settle();
  w.hold.add(figurePath);
  await show(w, node()); await settle();
  assert.doesNotMatch(text(), firstFigure, 'the second visit does not paint the first visit\'s figures');
  w.hold.delete(figurePath);
  w.held.get(figurePath)?.(answerSecond); await settle();
  assert.match(text(), secondFigure, 'the second visit shows what was read again');
  assert.doesNotMatch(text(), firstFigure);
}

const programs = (name: string, assignedAt = '2026-12-10T02:00:00.000Z') => ({ programs: [{ assignmentId: 'a1', programId: 'p1', name, isActive: true, sessionCount: 3, assignedAt }] });
const records = { records: [{ exerciseId: SQ, exerciseName: 'Back Squat', estimated1rm: 142, achievedAt: '2026-12-01T00:00:00.000Z' }] };
const lifts = (kg: number) => ({ lifts: [{ exerciseId: SQ, exerciseName: 'Back Squat', estimated1rm: kg, achievedAt: '2026-12-01T00:00:00.000Z' }] });

test('Programs I have sent: a second visit does not paint the last visit\'s programs for a trainee', async () => {
  const w = world(); ctl.gate = 'on';
  w.answers['/api/trainer/relationships'] = { asTrainer: [rel({})], asTrainee: [] };
  await revisit(w, () => dom.h(ProgramsSentTrialScreen as any, { onBack: () => {} }), `/api/trainer/trainees/${FRIEND}/programs`, programs('Alpha block'), /Alpha block/, programs('Beta block'), /Beta block/);
});

test('Trainee pipeline: a second visit does not paint the last visit\'s programs for a trainee', async () => {
  const w = world(); ctl.gate = 'on';
  w.answers['/api/trainer/relationships'] = { asTrainer: [rel({})], asTrainee: [] };
  await revisit(w, () => dom.h(TraineePipelineTrialScreen as any, { onBack: () => {} }), `/api/trainer/trainees/${FRIEND}/programs`, programs('x', '2026-12-09T02:00:00.000Z'), /program sent 7 days ago/, programs('x', '2026-12-13T02:00:00.000Z'), /program sent 3 days ago/);
});

test('Lift targets: a second visit does not paint the last visit\'s figures for a friend\'s target', async () => {
  const w = world(); ctl.gate = 'on';
  w.answers['/api/friends'] = { friendships: [friendship] };
  const best = { lift: 'squat', label: 'Squat', exerciseName: 'Back Squat', exerciseId: SQ, oneRmKg: 142, day: '2026-12-01' };
  const target = { kind: 'friend', friendId: FRIEND, friendName: 'Sam Test' };
  const card = () => dom.h(LiftTarget as any, { lift: 'squat', label: 'Squat', best, target, unit: 'kg', today: '2026-12-16', gate: 'on', refreshToken: 0, onSet: () => {}, onClear: () => {} });
  await revisit(w, card, `/api/friends/${FRIEND}/lifts`, lifts(151), /151/, lifts(163), /163/);
});

test('Compare with a friend, lifts: a second visit does not paint the last visit\'s lifts', async () => {
  const w = world(); ctl.gate = 'on';
  w.answers['/api/personal-records'] = records;
  w.answers['/api/next-session'] = { isRestDay: true, session: null };
  w.answers['/api/exercise-library'] = { exercises: [] };
  await revisit(w, () => dom.h(CompareLiftsTab as any, { friendId: FRIEND, friendName: 'Sam Test', refreshToken: 0 }), `/api/friends/${FRIEND}/lifts`, lifts(151), /151/, lifts(163), /163/);
});

test('Compare with a friend, days together: a second visit does not paint the last visit\'s feed', async () => {
  const w = world(); ctl.gate = 'on';
  w.answers['/api/friends'] = { friendships: [friendship] };
  w.answers['/api/streak-data'] = { trainedDays: { '2026-12-10': ['s'] } };
  const feed = (days: string[]) => ({ users: {}, events: days.map((d, i) => ({ type: 'achievement', userId: FRIEND, displayName: 'Sam Test', avatar: null, equippedTitle: null, occurredAt: `${d}T02:00:00.000Z`, payload: {}, eventKind: 'session', eventId: `e${i}` })) });
  await revisit(w, () => dom.h(TogetherDays as any, { userId: FRIEND, friendName: 'Sam Test', refreshToken: 0 }), '/api/friends/feed', feed(['2026-12-10', '2026-12-11', '2026-12-12']), /Sam Test on 3 days/, feed(['2026-12-10']), /Sam Test on 1 day\b/);
});
