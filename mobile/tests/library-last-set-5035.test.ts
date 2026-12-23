import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { shiftDateStr, todayInTz } from '@trainingai/shared/date-utils';
import type { AccountConnection } from '../src/features/account/session.ts';
import { HistoryOutbox, type HistoryOperation } from '../src/features/workouts/data/HistoryOutbox.ts';
import { exerciseHistorySpec, lastSetsSpec } from '../src/features/workouts/data/models.ts';
import { WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control as admin } from './fixtures/admin-exercises-stubs-5035.ts';
import { control } from './fixtures/library-last-set-stubs-4996.ts';

// #5035: the library shows every lift's last set, from one server read. Made-up lifts and numbers.
const stubs = here('./library-last-set-stubs-4996.ts');
const src = (path: string) => here(`../../src/features/workouts/${path}`);
const panel = here('../../src/features/admin/components/AdminExercisesPanel.tsx');
const dom = await loadDom([
  {
    from: panel,
    to: here('./admin-exercises-stubs-5035.ts'),
    specifiers: ['react-native', '../../../shared/ui/Pressable', '../../../shared/ui', '../../../shared/theme/ThemeProvider', '../../workouts/data/WorkoutDataProvider', './ConfirmSheet', './GifReviewSheet'],
  },
  {
    from: src('screens/ExerciseLibraryScreen.tsx'),
    to: stubs,
    specifiers: ['../../../shared/ui', '../../../shared/theme/ThemeProvider', '../components/WorkoutLayout', '../components/ResourceStatus', '../components/ExerciseHeading', '../components/ExerciseHistory', '../data/WorkoutDataProvider'],
  },
  { from: src('data/useLastSetLines.ts'), to: stubs, specifiers: ['../WorkoutProvider', '../logging/WorkoutJournalProvider', './WorkoutDataProvider', './HistoryQueueProvider'] },
]);
const { ExerciseLibraryScreen } = await import('../src/features/workouts/screens/ExerciseLibraryScreen.tsx');
const { AdminExercisesPanel } = await import('../src/features/admin/components/AdminExercisesPanel.tsx');
after(async () => dom.act(async () => dom.root.render(null)));

const today = todayInTz('Australia/Brisbane');
const ago = (n: number) => shiftDateStr(today, -n);
const origin = 'https://example.com';
const userId = '50000000-0000-4000-8000-000000000001';
const logId = (n: number) => `50000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const lift = (n: number) => ({ id: `lift-${n}`, name: `Test move ${n}`, equipment: ['Barbell'], muscles: [], exerciseType: 'weighted' });
const row = (n: number, days: number, weightKg: number, reps: number) => ({
  name: `Test move ${n}`, loggedAt: `${ago(days)}T02:00:00Z`, weightKg, reps,
  exerciseLogId: logId(n), workoutSessionId: logId(100 + n),
});
const flush = async () => {
  for (let i = 0; i < 4; i++) await dom.act(async () => dom.wait(15));
};
const doc = () => (globalThis as unknown as { document: Document }).document;
const line = (n: number) => doc().querySelector(`[data-row="Test move ${n}"]`)!.textContent;

/** A phone that holds only what `server` and the screen's own reads put on it. */
function phone(server: () => Promise<unknown>) {
  const values = new Map<string, string>();
  const asked: string[] = [];
  const gate = { reads: null as Promise<void> | null };
  const storage = {
    get: async (k: string) => values.get(k) ?? null,
    set: async (k: string, v: string) => void values.set(k, v),
    remove: async (k: string) => void values.delete(k),
    keys: async (prefix: string) => {
      await gate.reads;
      return [...values.keys()].filter((k) => k.startsWith(prefix));
    },
  };
  const resources = new WorkoutResources(storage, {
    origin,
    userId,
    timezone: 'Australia/Brisbane',
    get: async (path: string) => {
      asked.push(path);
      if (path === '/api/exercise-library') return { exercises: [0, 1, 2].map(lift) };
      if (path === '/api/personal-records') return { records: [] };
      if (path === '/api/exercise-history') {
        return { exerciseType: 'weighted', entries: [{ date: `${ago(2).replace(/-/g, '/')} 12:00`, sessionName: 'A', sets: 1, weightKg: [33], reps: [3], estimated1rm: null, volume: null, isDeload: false, rpeDelta: null }] };
      }
      return server();
    },
  } as unknown as AccountConnection);
  return { resources, asked, gate };
}
async function mount(resources: WorkoutResources) {
  control.resources = resources;
  control.queued = [];
  await dom.act(async () => dom.root.render(null));
  await show();
}
async function show() {
  await dom.act(async () => dom.root.render(dom.h(ExerciseLibraryScreen, { onBack() {} })));
  await flush();
}

test('a lift the phone holds nothing of shows its last set, and “Not logged yet” waits for the read', async () => {
  let answer!: (value: unknown) => void;
  const read = new Promise((resolve) => (answer = resolve));
  const { resources, asked } = phone(() => read);
  await mount(resources);
  assert.equal(line(0), '\u00a0');
  assert.equal(line(1), '\u00a0', 'not known while the read is under way');
  await dom.act(async () => answer({ lifts: [row(0, 40, 80, 8)] }));
  await flush();
  assert.equal(line(0), 'Last: 80 kg × 8, 40 days ago');
  assert.equal(line(1), 'Not logged yet');
  assert.equal(asked.filter((path) => path === lastSetsSpec.path).length, 1);
});

test('a failed read leaves the rows as they were', async () => {
  const { resources } = phone(async () => {
    throw new Error('offline');
  });
  await mount(resources);
  assert.deepEqual([line(0), line(1)], ['\u00a0', '\u00a0']);
});

test('a change to the lift histories retires the read', async () => {
  const { resources, asked } = phone(async () => ({ lifts: [] }));
  await mount(resources);
  resources.invalidate(['/api/exercise-history']);
  await resources.load(lastSetsSpec);
  assert.equal(asked.filter((path) => path === lastSetsSpec.path).length, 2);
});

test('a queued edit or delete wins over the server’s copy', async () => {
  const { resources } = phone(async () => ({ lifts: [row(0, 3, 80, 8), row(1, 3, 40, 5)] }));
  await mount(resources);
  control.queued = [
    { id: 'q1', domain: 'exercise_log_edit', date: ago(3), payload: { exerciseLogId: logId(0), weights: [70], reps: [6] } },
    { id: 'q2', domain: 'exercise_log_delete', date: ago(3), payload: { exerciseLogId: logId(1) } },
  ];
  await show();
  assert.equal(line(0), 'Last: 70 kg × 6, 3 days ago');
  assert.equal(line(1), '\u00a0', 'deleted, and nothing says it was never logged');
});

test('a confirmed edit never shows the old set while the phone reads its copies again', async () => {
  const { resources, gate } = phone(async () => ({ lifts: [row(0, 3, 80, 8)] }));
  await mount(resources);
  const edit = { id: 'q1', domain: 'exercise_log_edit', date: ago(3), payload: { exerciseLogId: logId(0), weights: [70], reps: [6] } } as unknown as HistoryOperation;
  control.queued = [edit];
  await show();
  // Confirmed: kept as applied and gone from the queue, with the re-read not yet back.
  await resources.rememberHistory(edit);
  let release!: () => void;
  gate.reads = new Promise((resolve) => (release = resolve));
  control.queued = [];
  await show();
  assert.equal(line(0), 'Last: 70 kg × 6, 3 days ago');
  await dom.act(async () => release());
  await flush();
  assert.equal(line(0), 'Last: 70 kg × 6, 3 days ago');
});

test('a row the server sent after a confirmed edit is the newer copy; a queued edit still wins over it', async () => {
  let shownByServer = row(0, 3, 80, 8);
  const { resources } = phone(async () => ({ lifts: [shownByServer] }));
  const edit = (id: string, weights: number[], reps: number[]) =>
    ({ id, domain: 'exercise_log_edit', date: ago(3), payload: { exerciseLogId: logId(0), weights, reps } }) as unknown as HistoryOperation;
  await resources.rememberHistory(edit('q1', [70], [6]));
  await dom.wait(5);
  // Changed again somewhere else, and read since.
  shownByServer = row(0, 3, 90, 5);
  resources.invalidate(['/api/exercise-history']);
  await dom.wait(5);
  await mount(resources);
  assert.equal(line(0), 'Last: 90 kg × 5, 3 days ago');
  control.queued = [edit('q2', [75], [4])];
  await show();
  assert.equal(line(0), 'Last: 75 kg × 4, 3 days ago');
});

test('renaming a lift as the admin has the last sets read again under its new name', async () => {
  const { resources, asked } = phone(async () => ({ lifts: [] }));
  await resources.load(lastSetsSpec);
  const sent: unknown[] = [];
  resources.write = (async (method, path, body, invalidate) => {
    sent.push([method, path, (body as { name: string }).name]);
    resources.invalidate(invalidate ?? []);
  }) as WorkoutResources['write'];
  admin.resources = resources;
  const press = async (name: string) =>
    dom.act(async () => (doc().querySelector(`[data-name="${name}"]`) as HTMLElement).click());
  await dom.act(async () => dom.root.render(dom.h(AdminExercisesPanel, { exercises: [{ ...lift(0), instructions: null, gifUrl: null, imageUrl: null }] as never })));
  await press('Edit Test move 0');
  await press('Exercise name');
  await press('Save');
  await flush();
  assert.deepEqual(sent, [['PATCH', '/api/admin/exercises', 'Test move new']]);
  await resources.load(lastSetsSpec);
  assert.equal(asked.filter((path) => path === lastSetsSpec.path).length, 2);
});

test('a lift’s history opened from the library fills its row at once', async () => {
  const { resources } = phone(async () => {
    throw new Error('offline');
  });
  await mount(resources);
  assert.equal(line(2), '\u00a0');
  await dom.act(async () => (doc().querySelector('[data-row="Test move 2"]') as HTMLElement).click());
  await dom.act(async () => resources.load(exerciseHistorySpec('Test move 2')));
  await flush();
  assert.equal(line(2), 'Last: 33 kg × 3, 2 days ago');
});

test('a change the server answered as superseded is not laid over the newer copy', async () => {
  const values = new Map<string, string>();
  const storage = {
    get: async (k: string) => values.get(k) ?? null,
    set: async (k: string, v: string) => void values.set(k, v),
    remove: async (k: string) => void values.delete(k),
  };
  const connection = {
    origin,
    userId,
    timezone: 'Australia/Brisbane',
    post: async () => ({ processed: 1, errors: [], warnings: [{ id: logId(9), warning: (await import('@trainingai/shared/sync/edited-at')).SUPERSEDED_WARNING }] }),
  } as unknown as AccountConnection;
  const resources = new WorkoutResources(storage, connection);
  const earlier = { id: logId(8), domain: 'exercise_log_edit', date: today, payload: { exerciseLogId: logId(0), weights: [60], reps: [2] } } as unknown as HistoryOperation;
  await resources.rememberHistory(earlier);
  const outbox = new HistoryOutbox(storage, connection, () => logId(9), () => {}, Date.now, (change, superseded) =>
    resources.rememberHistory(change, superseded),
  );
  await outbox.initialize();
  await outbox.enqueue('exercise_log_edit', today, { exerciseLogId: logId(0), weights: [65], reps: [3] });
  await outbox.sync();
  assert.deepEqual(outbox.getSnapshot().operations, []);
  assert.deepEqual(await resources.appliedHistory(), []);
});
