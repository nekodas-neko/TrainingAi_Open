import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { shiftDateStr, todayInTz } from '@trainingai/shared/date-utils';
import type { AccountConnection } from '../src/features/account/session.ts';
import { WorkoutResources, resourceKey } from '../src/features/workouts/data/WorkoutResources.ts';
import { lastSetLine, lastSets } from '../src/features/workouts/data/last-sets.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control } from './fixtures/library-last-set-stubs-4996.ts';

// #4996 item 2: every library row says what the lift's last set was. Made-up lifts and numbers.
const stubs = here('./library-last-set-stubs-4996.ts');
const src = (path: string) => here(`../../src/features/workouts/${path}`);
const dom = await loadDom([
  {
    from: src('screens/ExerciseLibraryScreen.tsx'),
    to: stubs,
    specifiers: ['../../../shared/ui', '../../../shared/theme/ThemeProvider', '../components/WorkoutLayout', '../components/ResourceStatus', '../components/ExerciseHeading', '../components/ExerciseHistory', '../data/WorkoutDataProvider'],
  },
  { from: src('data/useLastSetLines.ts'), to: stubs, specifiers: ['../WorkoutProvider', '../logging/WorkoutJournalProvider', './WorkoutDataProvider'] },
]);
const { ExerciseLibraryScreen } = await import('../src/features/workouts/screens/ExerciseLibraryScreen.tsx');
after(async () => dom.act(async () => dom.root.render(null)));

const today = todayInTz('Australia/Brisbane');
const ago = (n: number) => shiftDateStr(today, -n);
const weighted = { exerciseType: 'weighted' as const, weightUnit: 'kg' as const };
const held = { date: ago(3), weight: 80, reps: 8 };

test('the line reads in the lift’s own unit', () => {
  assert.equal(lastSetLine(held, null, weighted, today), 'Last: 80 kg × 8, 3 days ago');
  assert.equal(lastSetLine(held, ago(3), { ...weighted, weightUnit: 'lb' }, today), 'Last: 176.4 lb × 8, 3 days ago');
  assert.equal(lastSetLine({ date: today, weight: 0, reps: 1 }, null, { exerciseType: 'bodyweight', weightUnit: 'kg' }, today), 'Last: 1 rep, today');
  assert.equal(lastSetLine({ date: ago(1), weight: 10, reps: 6 }, null, { exerciseType: 'bodyweight', weightUnit: 'kg' }, today), 'Last: +10 kg × 6, yesterday');
});

test('“Not logged yet” only where the records list says so, and no set older than the record', () => {
  assert.equal(lastSetLine(undefined, null, weighted, today), 'Not logged yet');
  assert.equal(lastSetLine(undefined, undefined, weighted, today), '\u00a0', 'records not read: unknown');
  assert.equal(lastSetLine(undefined, ago(40), weighted, today), '\u00a0', 'logged, but the sets are not on the phone');
  assert.equal(lastSetLine(held, ago(1), weighted, today), '\u00a0', 'a newer session exists than the held one');
});

test('the newest day wins, and its last completed set is the one', () => {
  const set = (weight: string, reps: string, done = true) => ({ weight, reps, completedAt: done ? 1 : null });
  const found = lastSets({
    journal: [{ date: ago(2), status: 'completed', exercises: [{ name: 'Test press', skipped: false, sets: [set('60', '10'), set('62.5', '7'), set('65', '5', false)] }] }],
    days: [{ date: ago(9), exercises: [{ name: 'Test press', setWeights: [50], weightKg: 50, reps: [5] }, { name: 'Test row', setWeights: [], weightKg: 40, reps: [12, 11] }] }],
    histories: [{ name: 'Test curl', entries: [{ date: ago(5).replace(/-/g, '/'), weightKg: [15], reps: [9] } as never] }],
    program: [{ name: 'test press', lastDate: ago(4), lastWeights: [70], lastReps: [3] }],
  });
  assert.deepEqual(found.get('test press'), { date: ago(2), weight: 62.5, reps: 7 });
  assert.deepEqual(found.get('test row'), { date: ago(9), weight: 40, reps: 11 });
  assert.deepEqual(found.get('test curl'), { date: ago(5), weight: 15, reps: 9 });
});

const lift = (n: number, name: string) => ({ id: `lift-${n}`, name, equipment: ['Barbell'], muscles: [], exerciseType: 'weighted' });
const origin = 'https://example.com';
const userId = '40000000-0000-4000-8000-000000000001';

test('the whole list takes its last sets from one read of the saved copies, and asks the server for none', async () => {
  const lifts = Array.from({ length: 200 }, (_, i) => lift(i, `Test move ${i}`));
  const copy = (spec: { path: string; query?: Record<string, string> }, data: unknown) =>
    [`workout-resource.v1:${resourceKey(spec)}`, JSON.stringify({ origin, userId, savedAt: Date.now(), data })] as const;
  const day = (date: string, name: string, weight: number) =>
    copy({ path: '/api/day-log', query: { date } }, {
      date,
      exercises: [{ name, sessionName: 'A', exerciseType: 'weighted', weightKg: weight, setWeights: [weight], sets: 1, reps: [8], timeToCompleteSet: null, loggedAt: null, exerciseLogId: 'l', workoutSessionId: 'w' }],
    });
  const values = new Map<string, string>([day(ago(3), 'Test move 0', 80), day(ago(10), 'Test move 1', 40)]);
  const batches: number[] = [];
  const asked: string[] = [];
  const storage = {
    get: async (k: string) => values.get(k) ?? null,
    set: async (k: string, v: string) => void values.set(k, v),
    remove: async (k: string) => void values.delete(k),
    keys: async (prefix: string) => [...values.keys()].filter((k) => k.startsWith(prefix)),
    getMany: async (keys: string[]) => {
      if (keys.some((k) => k.includes('/api/day-log'))) batches.push(keys.length);
      return new Map(keys.filter((k) => values.has(k)).map((k) => [k, values.get(k)!]));
    },
  };
  control.resources = new WorkoutResources(storage, {
    origin,
    userId,
    timezone: 'Australia/Brisbane',
    get: async (path: string) => {
      asked.push(path);
      if (path === '/api/exercise-library') return { exercises: lifts };
      return { records: [{ exerciseName: 'Test move 2', estimated1rm: 50, achievedAt: `${ago(30)}T02:00:00Z` }] };
    },
  } as unknown as AccountConnection);
  control.units = { 'Test move 1': 'lb' };
  await dom.act(async () => dom.root.render(dom.h(ExerciseLibraryScreen, { onBack() {} })));
  for (let i = 0; i < 3; i++) await dom.act(async () => dom.wait(30));
  const doc = (globalThis as unknown as { document: Document }).document;
  const line = (name: string) => doc.querySelector(`[data-row="${name}"]`)!.textContent;
  assert.equal(line('Test move 0'), 'Last: 80 kg × 8, 3 days ago');
  assert.equal(line('Test move 1'), 'Last: 88.2 lb × 8, 10 days ago');
  assert.equal(line('Test move 2'), '\u00a0');
  assert.equal(line('Test move 3'), 'Not logged yet');
  assert.deepEqual(batches, [2], 'every saved day in one read');
  assert.deepEqual([...new Set(asked)].sort(), ['/api/exercise-library', '/api/personal-records']);
});
