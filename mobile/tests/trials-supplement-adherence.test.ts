import assert from 'node:assert/strict';
import test from 'node:test';
import {
  GRID_DAYS,
  adherence,
  countLine,
  gridDates,
  gridLabel,
  listed,
  scheduledFrom,
  supplementLogRangeSpec,
  type SupplementLogRow,
} from '../src/features/trials/data/supplement-adherence.ts';
import { shiftDateStr } from '@trainingai/shared/date-utils';

// Made-up supplements. Today is 14 Dec; the grid is the 30 days before it, 14 Nov to 13 Dec.
const TODAY = '2026-12-14';
const TZ = 'Australia/Brisbane';
const ID = '11111111-1111-4111-8111-111111111111';
const dates = gridDates(TODAY);
const log = (date: string, extra: Partial<SupplementLogRow> = {}): SupplementLogRow => ({ supplementId: ID, logDate: date, source: 'manual', amount: null, ...extra });
const states = (a: ReturnType<typeof adherence>) => a.cells.map((c) => c.state);

test('the grid is the 30 days before today, oldest first', () => {
  assert.equal(dates.length, GRID_DAYS);
  assert.equal(dates[0], '2026-11-14');
  assert.equal(dates[29], '2026-12-13');
});

test('taken, missed and not scheduled, with the count', () => {
  const def = { id: ID, name: 'Creatine', startedOn: '2026-11-01' };
  const taken = dates.filter((_, i) => i % 5 !== 0); // 24 of 30
  const a = adherence(def, taken.map((d) => log(d)), TODAY, TZ);
  assert.equal(a.taken, 24);
  assert.equal(a.scheduled, 30);
  assert.equal(states(a).filter((s) => s === 'missed').length, 6);
  assert.equal(countLine(a), 'Taken 24 of 30 days.');
  assert.equal(gridLabel('Creatine', a), 'Creatine. Taken 24 of 30 days. Missed 14 November, 19 November, 24 November, 29 November, 4 December and 9 December.');
});

test('the grid label names the missed runs and the unscheduled days: a single day, a run, a month boundary, and none missed', () => {
  const def = { id: ID, name: 'Creatine', startedOn: '2026-11-01' };
  const without = (skip: string[]) => dates.filter((d) => !skip.includes(d)).map((d) => log(d));
  const label = (skip: string[], d: typeof def & { startedOn: string } = def, from = '') =>
    gridLabel('Creatine', adherence(d, without(skip).filter((r) => r.logDate >= from), TODAY, TZ));
  assert.equal(
    label(['2026-12-03', '2026-12-04', '2026-12-05', '2026-12-09']),
    'Creatine. Taken 26 of 30 days. Missed 3 to 5 December and 9 December.',
  );
  assert.equal(label(['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02']), 'Creatine. Taken 26 of 30 days. Missed 29 November to 2 December.');
  assert.equal(label([]), 'Creatine. Taken 30 of 30 days.');
  // Started 4 Dec: the days before are not scheduled, and missing 9 Dec is still named.
  assert.equal(
    label(['2026-12-09'], { ...def, startedOn: '2026-12-04' }, '2026-12-04'),
    'Creatine. Taken 9 of 10 scheduled days. Missed 9 December. Not scheduled before 4 December.',
  );
  // Stopped 20 Nov: the days after are not scheduled.
  const stopped = adherence({ ...def, stoppedOn: '2026-11-20' }, dates.slice(0, 7).map((d) => log(d)), TODAY, TZ);
  assert.equal(gridLabel('Creatine', stopped), 'Creatine. Taken 7 of 7 scheduled days. Not scheduled from 21 November.');
});

test('a supplement added mid-window counts only from the day it was added', () => {
  // Added 10 days before today, so 10 scheduled days (4 to 13 Dec) of the 30; no start date of its own.
  const createdAt = '2026-12-04T02:00:00.000Z'; // local midday on 4 Dec
  const def = { id: ID, name: 'Vitamin D', createdAt };
  const a = adherence(def, [log('2026-12-05'), log('2026-12-06')], TODAY, TZ);
  assert.equal(a.scheduled, 10);
  assert.equal(a.taken, 2);
  assert.equal(states(a).slice(0, 20).every((s) => s === 'none'), true);
  assert.equal(countLine(a), 'Taken 2 of 10 scheduled days.');
  // Its own start date wins over the day it was added.
  assert.equal(adherence({ ...def, startedOn: '2026-12-10' }, [], TODAY, TZ).scheduled, 4);
  // With neither, it counts from its first dose in the window, never from before it.
  assert.equal(scheduledFrom({ id: ID, name: 'x' }, ['2026-12-08', '2026-12-02'], TZ), '2026-12-02');
  assert.equal(adherence({ id: ID, name: 'x' }, [log('2026-12-11')], TODAY, TZ).scheduled, 3);
});

test('a stop date ends the schedule, and a dose on an unscheduled day still shows as taken', () => {
  const def = { id: ID, name: 'Course', startedOn: '2026-11-20', stoppedOn: '2026-12-01' };
  const a = adherence(def, [log('2026-11-18'), log('2026-11-25')], TODAY, TZ);
  assert.equal(a.scheduled, 13); // 20 Nov to 1 Dec is 12 days, plus the taken day before the start
  assert.equal(a.cells.find((c) => c.date === '2026-11-18')!.state, 'taken');
  assert.equal(a.cells.find((c) => c.date === '2026-12-02')!.state, 'none');
});

test('a deleted dose, another supplement’s dose and a dose outside the grid do not count; a meal’s dose does', () => {
  const def = { id: ID, name: 'Omega', startedOn: '2026-11-01' };
  const rows = [
    log('2026-12-01', { deletedAt: '2026-12-02T00:00:00Z' }),
    log('2026-12-02', { supplementId: '22222222-2222-4222-8222-222222222222' }),
    log('2026-12-14'), // today is not on the grid
    log('2026-11-13'), // the day before the grid
    log('2026/12/03', { source: 'meal' }),
    log('2026-12-03'), // a second dose the same day is still one day
  ];
  const a = adherence(def, rows, TODAY, TZ);
  assert.equal(a.taken, 1);
  assert.equal(a.cells.find((c) => c.date === '2026-12-03')!.state, 'taken');
  assert.equal(a.cells.find((c) => c.date === '2026-12-01')!.state, 'missed');
});

test('a supplement not scheduled in the window says so, and only supplements in use are listed in the app’s order', () => {
  const none = adherence({ id: ID, name: 'Old', startedOn: '2026-01-01', stoppedOn: '2026-02-01' }, [], TODAY, TZ);
  assert.equal(none.scheduled, 0);
  assert.equal(countLine(none), 'Not scheduled in these 30 days.');
  const defs = [
    { id: 'b', name: 'B', active: true, sortOrder: 2 },
    { id: 'c', name: 'C', active: false, sortOrder: 0 },
    { id: 'a', name: 'A', active: true, sortOrder: 1 },
  ];
  assert.deepEqual(listed(defs).map((d) => d.id), ['a', 'b']);
});

test('the dose read is one supplement’s range, never saved on the phone, and refuses a bad id', () => {
  const spec = supplementLogRangeSpec(ID, TODAY);
  assert.equal(spec.path, `/api/supplements/${ID}/log/range`);
  assert.deepEqual(spec.query, { from: '2026-11-14', to: shiftDateStr(TODAY, -1) });
  assert.equal(spec.cache(), false);
  assert.throws(() => supplementLogRangeSpec('../x', TODAY));
});
