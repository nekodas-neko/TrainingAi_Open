import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
const stubs = here('./tonight-lifts-real-hook-stubs.ts');
const src = (f: string) => here(`../../src/features/${f}`);
const UI = '../../../shared/ui';
const dom = await loadDom([
  { from: src('trials/screens/FriendsTonightLiftsTrialScreen.tsx'), to: stubs, specifiers: [UI, '../../../shared/theme/ThemeProvider', '../../workouts/WorkoutProvider', '../../workouts/logging/WorkoutJournalProvider', '../data/useTrials', '../components/TrialOff'] },
  { from: src('workouts/data/WorkoutDataProvider.tsx'), to: stubs, specifiers: ['../../account/AccountProvider', '../../../core/storage/StorageProvider', '../WorkoutProvider', 'expo-crypto', '../../../core/sync/resume'] },
]);
const { WorkoutResources } = await import('../src/features/workouts/data/WorkoutResources.ts');
const { WorkoutResourcesProvider } = await import('../src/features/workouts/data/WorkoutDataProvider.tsx');
const { FriendsTonightLiftsTrialScreen } = await import('../src/features/trials/screens/FriendsTonightLiftsTrialScreen.tsx');
const { ctl } = await import('./fixtures/tonight-lifts-real-hook-stubs.ts');

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SQ = U(901), BP = U(902);
const fr = (n: number, name: string) => ({ id: U(100 + n), requesterId: U(1), addresseeId: U(100 + n), status: 'accepted', createdAt: 'x', updatedAt: 'x', otherUser: { id: U(n), displayName: name, name, avatar: null, friendCode: null, equippedTitle: null } });
const lift = (id: string | null, kg: number, name: string) => ({ exerciseId: id, exerciseName: name, estimated1rm: kg, achievedAt: '2026-12-01T00:00:00.000Z' });

const clock = { t: Date.now() };
function world() {
  const log: { path: string; at: number }[] = [];
  const gates = new Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  const answers: Record<string, unknown> = {};
  let seq = 0;
  const storageOps: string[] = [];
  const disk = new Map<string, string>();
  const storage = {
    get: async (k: string) => (storageOps.push('get ' + k), disk.get(k) ?? null),
    set: async (k: string, v: string) => (storageOps.push('set ' + k), void disk.set(k, v)),
    remove: async (k: string) => (storageOps.push('remove ' + k), void disk.delete(k)),
    // A real store lists keys asynchronously; a slow listing is what let a late reset blank a remounted reader.
    keys: async (prefix: string) => (await new Promise((r) => setTimeout(r, 20)), [...disk.keys()].filter((k) => k.startsWith(prefix))),
  };
  const connection: any = {
    origin: 'https://x.test', userId: 'u1', timezone: 'UTC',
    get: (path0: string, query?: Record<string, string>) => {
      const path = query ? `${path0}?${new URLSearchParams(query).toString()}` : path0;
      log.push({ path, at: ++seq });
      if (path.startsWith('/api/friends/') && path.endsWith('/lifts') ) {
        return new Promise((resolve, reject) => { gates.set(path, { resolve, reject }); });
      }
      if (path in answers) return Promise.resolve(answers[path]);
      return Promise.reject(new Error('no answer ' + path));
    },
    post: async () => { throw new Error('offline'); },
  };
  return { log, gates, answers, storageOps, disk, connection, storage };
}
const doc = () => (globalThis as any).document as Document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const settle = () => dom.act(async () => dom.wait(30));
const lifts = (w: ReturnType<typeof world>) => w.log.filter((l) => /\/api\/friends\/.*\/lifts/.test(l.path)).map((l) => l.path);

function setup(w: ReturnType<typeof world>, key = 'a') {
  w.answers['/api/next-session'] = { isRestDay: false, session: { name: 'Upper', exercises: [{ exerciseName: 'Back Squat' }, { exerciseName: 'Bench Press' }, { exerciseName: 'Old Press' }] } };
  w.answers['/api/exercise-library'] = { exercises: [{ id: SQ, name: 'Back Squat' }, { id: BP, name: 'Bench Press' }, { id: U(903), name: 'Old Press', mergedInto: BP }, { id: U(904), name: 'Row' }, { id: U(905), name: 'row' }] };
  w.answers['/api/personal-records'] = { records: [lift(SQ, 142, 'Back Squat'), lift(BP, 95, 'Bench Press')] };
  w.answers['/api/friends'] = { friendships: [fr(1, 'Aaa Sam'), fr(2, 'Bbb Priya'), fr(3, 'Ccc Jo')] };
  const res = new WorkoutResources(w.storage as any, w.connection, () => clock.t, () => U(777));
  const el = (show = true) => dom.h(WorkoutResourcesProvider as any, { resources: res }, show ? dom.h(FriendsTonightLiftsTrialScreen as any, { key, onBack: () => {} }) : null);
  return { res, el };
}


// Friends' numbers for tonight's lifts with the real resource layer (#4834 round 2). The rendered tests in
// trials-friends-tonight-lifts.test.ts stub the data hook; these run the real one.

test('friends are read one at a time; a failed friend has its own Retry; nothing of a friend is saved', async () => {
  const w = world(); const { el } = setup(w); ctl.gate = 'on';
  await dom.act(async () => dom.root.render(el())); await settle();
  assert.deepEqual(lifts(w), [`/api/friends/${U(1)}/lifts`]);
  w.gates.get(`/api/friends/${U(1)}/lifts`)!.resolve({ lifts: [lift(SQ, 160, 'Back Squat')] }); await settle();
  assert.deepEqual(lifts(w), [`/api/friends/${U(1)}/lifts`, `/api/friends/${U(2)}/lifts`]);
  w.gates.get(`/api/friends/${U(2)}/lifts`)!.reject(new Error('500')); await settle();
  assert.equal(lifts(w).length, 3);
  w.gates.get(`/api/friends/${U(3)}/lifts`)!.resolve({ lifts: [lift(SQ, 100, 'Back Squat')] }); await settle();
  assert.match(text(), /Aaa Sam 160 kg/);
  assert.match(text(), /Ccc Jo 100 kg/);
  assert.match(text(), /Retry Bbb Priya/);
  assert.doesNotMatch(text(), /Retry Aaa|Retry Ccc/);
  const before = lifts(w).length;
  await dom.click('Retry Bbb Priya'); await settle();
  assert.deepEqual(lifts(w).slice(before), [`/api/friends/${U(2)}/lifts`]);
  w.gates.get(`/api/friends/${U(2)}/lifts`)!.resolve({ lifts: [lift(SQ, 105, 'Back Squat')] }); await settle();
  assert.match(text(), /Bbb Priya 105 kg/);
  await dom.act(async () => dom.wait(600));
  assert.ok(![...w.disk.keys()].some((k) => k.includes('/lifts')), 'no friend lifts on disk');
  assert.ok(!w.storageOps.some((k) => k.startsWith('set ') && k.includes('/lifts')), 'a friend lifts copy is never written');
});

test('leaving the screen and coming back reads every friend again, one at a time, with no old figures first', async () => {
  const w = world(); const { el } = setup(w); ctl.gate = 'on';
  await dom.act(async () => dom.root.render(el())); await settle();
  for (const n of [1, 2, 3]) {
    w.gates.get(`/api/friends/${U(n)}/lifts`)!.resolve({ lifts: [lift(SQ, 150 + n, 'Back Squat')] });
    await settle();
  }
  assert.match(text(), /Aaa Sam 151 kg/);
  const n1 = lifts(w).length;
  await dom.act(async () => dom.root.render(el(false))); await settle();
  w.gates.clear();
  await dom.act(async () => dom.root.render(el())); await settle();
  assert.doesNotMatch(text(), /151|152|153/, 'the last visit\'s figures are not painted');
  assert.deepEqual(lifts(w).slice(n1), [`/api/friends/${U(1)}/lifts`], 'only friend 1 is read first');
  w.gates.get(`/api/friends/${U(1)}/lifts`)!.resolve({ lifts: [lift(SQ, 171, 'Back Squat')] }); await settle();
  assert.deepEqual(lifts(w).slice(n1), [`/api/friends/${U(1)}/lifts`, `/api/friends/${U(2)}/lifts`]);
  assert.match(text(), /Aaa Sam 171 kg/);
});

test('a remount in the same render (a re-keyed screen) reads afresh and is never left blank', async () => {
  const w = world(); const { res, el } = setup(w, 'a'); ctl.gate = 'on';
  await dom.act(async () => dom.root.render(el())); await settle();
  for (const n of [1, 2, 3]) {
    w.gates.get(`/api/friends/${U(n)}/lifts`)!.resolve({ lifts: [lift(SQ, 150 + n, 'Back Squat')] });
    await settle();
  }
  w.gates.clear();
  // Same resources; only the screen's key changes, so it unmounts and mounts in one commit.
  const rekeyed = dom.h(WorkoutResourcesProvider as any, { resources: res }, dom.h(FriendsTonightLiftsTrialScreen as any, { key: 'b', onBack: () => {} }));
  await dom.act(async () => dom.root.render(rekeyed));
  await settle();
  // Each friend is read again (none is left on a blank, held state), and the new answers are what show.
  for (const n of [1, 2, 3]) {
    const path = `/api/friends/${U(n)}/lifts`;
    for (let tries = 0; tries < 20 && !w.gates.has(path); tries++) await settle();
    assert.ok(w.gates.has(path), `friend ${n} is read again`);
    w.gates.get(path)!.resolve({ lifts: [lift(SQ, 180 + n, 'Back Squat')] });
    await settle();
  }
  assert.match(text(), /Aaa Sam 181 kg/);
  assert.match(text(), /Bbb Priya 182 kg/);
  assert.match(text(), /Ccc Jo 183 kg/);
});

// #4835: the planned exercises are matched by the program's own exercise ids; the names are the fallback only.
const PROG = U(555);
const IDS = `/api/trials/program-exercise-ids?programId=${PROG}`;
function planned(w: ReturnType<typeof world>) {
  // The plan's "Back Squat" is a different exercise (SQ2) from the library's "Back Squat" (SQ).
  const SQ2 = U(950);
  w.answers['/api/next-session'] = { isRestDay: false, session: { name: 'Upper', programId: PROG, position: 0, exercises: [{ exerciseName: 'Back Squat', position: 0 }] } };
  w.answers['/api/personal-records'] = { records: [lift(SQ, 142, 'Back Squat'), lift(SQ2, 120, 'Back Squat')] };
  w.answers['/api/friends'] = { friendships: [] };
  return SQ2;
}

test('#4835: a planned exercise is matched by the id the program read gives, not by the library entry sharing its name', async () => {
  const w = world(); const { el } = setup(w); ctl.gate = 'on';
  const SQ2 = planned(w);
  w.answers[IDS] = { sessions: [{ position: 0, exercises: [{ position: 0, exerciseId: SQ2 }] }] };
  await dom.act(async () => dom.root.render(el())); await settle();
  assert.ok(w.log.some((l) => l.path.includes('program-exercise-ids') && l.path.includes(PROG)), 'the ids are read for the session\'s program: ' + w.log.map((l) => l.path).join(' '));
  assert.match(text(), /Back Squat: you 120 kg/);
  assert.doesNotMatch(text(), /142/);
});

test('#4835: when the ids cannot be read the names are the fallback, as before', async () => {
  const w = world(); const { el } = setup(w); ctl.gate = 'on';
  planned(w);
  await dom.act(async () => dom.root.render(el())); await settle();
  assert.match(text(), /Back Squat: you 142 kg/);
});

test('#4846: pull to refresh reads the ids again, so a failed ids read recovers without waiting out the cache', async () => {
  const w = world(); const { el } = setup(w); ctl.gate = 'on';
  const SQ2 = planned(w);
  await dom.act(async () => dom.root.render(el())); await settle();
  assert.match(text(), /Back Squat: you 142 kg/, 'the ids read failed, so names are used');
  w.answers[IDS] = { sessions: [{ position: 0, exercises: [{ position: 0, exerciseId: SQ2 }] }] };
  const before = w.log.filter((l) => l.path.includes('program-exercise-ids')).length;
  await dom.click('Pull to refresh'); await settle();
  assert.ok(w.log.filter((l) => l.path.includes('program-exercise-ids')).length > before, 'the ids are read again');
  assert.match(text(), /Back Squat: you 120 kg/);
});

test('#4846: a phone-local program id is resolved to its server id before the ids route is asked', async () => {
  const w = world(); const { res, el } = setup(w); ctl.gate = 'on';
  const SQ2 = planned(w);
  const LOCAL = 'local-program-1';
  w.answers['/api/next-session'] = { isRestDay: false, session: { name: 'Upper', programId: LOCAL, position: 0, exercises: [{ exerciseName: 'Back Squat', position: 0 }] } };
  w.answers[IDS] = { sessions: [{ position: 0, exercises: [{ position: 0, exerciseId: SQ2 }] }] };
  (res.changes as any).resolveProgramId = (id: string) => (id === LOCAL ? PROG : id);
  await dom.act(async () => dom.root.render(el())); await settle();
  const asked = w.log.filter((l) => l.path.includes('program-exercise-ids')).map((l) => l.path);
  assert.ok(asked.length > 0 && asked.every((p) => p === IDS), 'asked with the server id: ' + asked.join(' '));
  assert.match(text(), /Back Squat: you 120 kg/);
});

after(async () => { await dom.act(async () => dom.root.render(null)); });
