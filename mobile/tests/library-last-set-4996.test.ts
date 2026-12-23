import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { z } from 'zod';
import { shiftDateStr, toAestDay, todayInTz } from '@trainingai/shared/date-utils';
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
  { from: src('data/useLastSetLines.ts'), to: stubs, specifiers: ['../WorkoutProvider', '../logging/WorkoutJournalProvider', './WorkoutDataProvider', './HistoryQueueProvider'] },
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

test('“Not logged yet” only for a lift known never to have been logged, and no set older than the record', () => {
  assert.equal(lastSetLine(null, undefined, weighted, today), 'Not logged yet');
  assert.equal(lastSetLine(undefined, undefined, weighted, today), '\u00a0', 'not known either way');
  assert.equal(lastSetLine(undefined, ago(40), weighted, today), '\u00a0', 'logged, but the sets are not on the phone');
  assert.equal(lastSetLine(held, ago(1), weighted, today), '\u00a0', 'a newer session exists than the held one');
});

const set = (weight: string, reps: string, at: number | null = 1) => ({ weight, reps, completedAt: at });
const workout = (id: string, date: string, ...sets: ReturnType<typeof set>[]) => ({
  id, date, status: 'completed', exercises: [{ logId: `log-${id}`, name: 'Test press', skipped: false, sets }],
});
const dayCopy = (date: string, weight: number, savedAt = Date.now(), current = true) => ({
  date, savedAt, current,
  exercises: [{ name: 'Test press', setWeights: [weight], weightKg: weight, reps: [5], loggedAt: null, exerciseLogId: 'log-d', workoutSessionId: 'd' }],
});
const historyCopy = (date: string, weight: number, savedAt = Date.now(), current = true) => ({
  name: 'Test press', savedAt, current, entries: [{ date: date.replace(/-/g, '/'), weightKg: [weight], reps: [9] } as never],
});
const found = (sources: Partial<Parameters<typeof lastSets>[0]>) =>
  lastSets({
    journal: [], days: [], histories: [], operations: [], unsent: false, recordTimes: new Map(),
    program: { lifts: [], savedAt: Date.now(), current: true },
    dayOf: (at) => toAestDay(new Date(at), 'Australia/Brisbane'),
    ...sources,
  }).get('test press');

test('the newest day wins, and its last completed set is the one', () => {
  const held = found({
    journal: [workout('a', ago(2), set('60', '10'), set('62.5', '7'), set('65', '5', null))],
    days: [dayCopy(ago(9), 50)],
    histories: [historyCopy(ago(5), 15)],
    program: { lifts: [{ name: 'test press', lastDate: ago(4), lastWeights: [70], lastReps: [3] }], savedAt: Date.now(), current: true },
  });
  assert.deepEqual(held, { date: ago(2), weight: 62.5, reps: 7 });
});

test('the later of two sessions on one day is the last one', () => {
  const held = found({ journal: [workout('a', today, set('60', '8', 1000)), workout('b', today, set('70', '6', 2000))] });
  assert.equal(held?.weight, 70);
});

test('a queued or confirmed history edit is laid over what the phone holds, and a delete removes it', () => {
  const journal = [workout('a', ago(1), set('60', '8'))];
  const edit = { domain: 'exercise_log_edit', payload: { exerciseLogId: 'log-a', weights: [55], reps: [4] } } as never;
  assert.deepEqual(found({ journal, operations: [edit] }), { date: ago(1), weight: 55, reps: 4 });
  const gone = { domain: 'exercise_log_delete', payload: { exerciseLogId: 'log-d' } } as never;
  assert.equal(found({ days: [dayCopy(ago(1), 80)], operations: [gone] }), undefined);
});

test('never logged takes a current, empty read of that lift’s history and nothing else holding a log', () => {
  const empty = (savedAt = Date.now(), current = true) => ({ name: 'Test press', savedAt, current, entries: [] });
  assert.equal(found({}), undefined, 'no read at all: unknown');
  assert.equal(found({ histories: [empty()] }), null);
  assert.equal(found({ histories: [empty(Date.now(), false)] }), undefined, 'the read was invalidated');
  assert.equal(found({ histories: [empty()], unsent: true }), undefined);
  assert.equal(found({ histories: [empty()], recordTimes: new Map([['test press', 1]]) }), undefined, 'a record');
  const underway = { ...workout('a', today, set('60', '8')), status: 'active' };
  assert.equal(found({ histories: [empty()], journal: [underway] }), undefined, 'logged in the workout under way');
});

test('a saved copy counts only while nothing has invalidated it and it is newer than what the phone knows', () => {
  assert.equal(found({ histories: [historyCopy(ago(20), 15, Date.now(), false)] }), undefined, 'invalidated');
  const earlier = Date.now() - 10 * 86_400_000;
  assert.equal(found({ histories: [historyCopy(ago(20), 15, earlier)], days: [dayCopy(ago(3), 50, Date.now(), false)] }), undefined, 'a later day is known');
  assert.equal(found({ histories: [historyCopy(ago(20), 15, earlier)], recordTimes: new Map([['test press', Date.now()]]) }), undefined, 'a later record');
  assert.equal(found({ histories: [historyCopy(ago(20), 15)], unsent: true }), undefined, 'a change is still to upload');
});

test('a saved day is not the last one while the phone knows a later day', () => {
  // An old day opened today is current; the later one was retired by a food log.
  const days = [dayCopy(ago(200), 40), dayCopy(ago(21), 80, Date.now(), false)];
  assert.equal(found({ days }), undefined);
  assert.equal(found({ days: [dayCopy(ago(200), 40), dayCopy(ago(21), 80)] })?.weight, 80);
});

test('sets finished before the lift was skipped count: they are uploaded', () => {
  const skipped = workout('b', today, set('80', '5'), set('80', '5', null));
  skipped.exercises[0].skipped = true;
  assert.equal(found({ journal: [workout('a', ago(7), set('60', '5')), skipped] })?.weight, 80);
  const empty = { name: 'Test press', savedAt: Date.now(), current: true, entries: [] };
  assert.equal(found({ journal: [skipped], histories: [empty] })?.weight, 80, 'not “never logged”');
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
  const history = copy({ path: '/api/exercise-history', query: { name: 'Test move 3' } }, { entries: [], exerciseType: 'weighted' });
  const values = new Map<string, string>([day(ago(3), 'Test move 0', 80), day(ago(10), 'Test move 1', 40), history]);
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
  assert.equal(line('Test move 4'), '\u00a0', 'its history was never read');
  assert.deepEqual(batches, [2], 'every saved day in one read');
  assert.deepEqual([...new Set(asked)].sort(), ['/api/exercise-history/last-sets', '/api/exercise-library', '/api/personal-records']);
});

test('the phone remembers which saved views were invalidated, also after a restart', async () => {
  const values = new Map<string, string>();
  const storage = {
    get: async (k: string) => values.get(k) ?? null,
    set: async (k: string, v: string) => void values.set(k, v),
    remove: async (k: string) => void values.delete(k),
    keys: async (prefix: string) => [...values.keys()].filter((k) => k.startsWith(prefix)),
  };
  const connection = { origin, userId, timezone: 'Australia/Brisbane', get: async () => ({ date: today, exercises: [] }) } as unknown as AccountConnection;
  const spec = { path: '/api/day-log', query: { date: today }, schema: z.object({ date: z.string() }) };
  const first = new WorkoutResources(storage, connection);
  await first.download(spec);
  assert.equal((await first.savedViews('/api/day-log', spec.schema))[0].current, true);
  first.invalidate(['/api/nutrition']);
  assert.equal((await first.savedViews('/api/day-log', spec.schema))[0].current, true, 'another view’s invalidation');
  first.invalidate(['/api/day-log']);
  await first.writeCount();
  const restarted = new WorkoutResources(storage, connection);
  assert.equal((await restarted.savedViews('/api/day-log', spec.schema))[0].current, false);
});
