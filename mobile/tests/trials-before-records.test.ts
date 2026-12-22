import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import {
  RECORD_DAYS,
  beforeRecords,
  hrvNightsSpec,
  rowLabel,
  rowLines,
  sinceText,
  type BeforeInputs,
  type RecordInput,
} from '../src/features/trials/data/before-records.ts';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { defaultTrialState } from '../src/features/trials/data/trial-state.ts';
import { trialById } from '../src/features/trials/registry.ts';

const TODAY = '2026-12-14';
const TZ = 'Australia/Brisbane';
const day = (offset: number) => shiftDateStr(TODAY, offset);
/** A record set at local midday on the given day (made-up lift). */
const record = (offset: number, name = 'Squat', kg = 140): RecordInput => ({ exerciseName: name, estimated1rm: kg, achievedAt: `${day(offset)}T02:00:00.000Z` });
const night = (offset: number, hours: number | null = 7.4) => ({ date: day(offset), durationHours: hours, sleepStart: `${day(offset - 1)}T12:30:00Z` });
const counted = (offset: number, proteinG: number | null, complete = true) => ({ date: day(offset), isToday: offset === 0, calories: 2000, proteinG, foodLoggingComplete: complete });
const vitals = (offset: number, hrvMs: number | null, hrvBaseline: number | null = 60) => ({ date: day(offset), hrvMs, hrvBaseline });
const lift = (offset: number) => ({ date: day(offset) });

const full = (): BeforeInputs => ({
  nights: [night(-10), night(-30, 6.5)],
  counted: [counted(-11, 128), counted(-31, 95)],
  vitals: [vitals(-10, 66), vitals(-30, 54)],
  lifts: [lift(-13), lift(-10), lift(-33), lift(-30)],
});

test('a full history gives one row per record with each figure and its words', () => {
  const rows = beforeRecords([record(-10), record(-30, 'Bench press', 100)], TODAY, TZ, full());
  assert.equal(rows.length, 2);
  const [squat, bench] = rows;
  assert.deepEqual(rowLines(squat), [
    'Sleep that night: 7 h 24 min',
    'HRV that morning: 10% above your usual',
    'Protein the day before: 128 g',
    'Since your last session: 3 days',
  ]);
  assert.deepEqual(rowLines(bench), [
    'Sleep that night: 6 h 30 min',
    'HRV that morning: 10% below your usual',
    'Protein the day before: 95 g',
    'Since your last session: 3 days',
  ]);
  assert.equal(
    rowLabel(squat, '140 kg'),
    'Squat, 140 kg on 4 Dec, 1 record. Sleep that night: 7 h 24 min. HRV that morning: 10% above your usual. Protein the day before: 128 g. Since your last session: 3 days.',
  );
});

test('only records of the last 90 days are listed, newest first, and an unreadable one is skipped', () => {
  const rows = beforeRecords(
    [record(-RECORD_DAYS - 1, 'Old'), record(-RECORD_DAYS, 'Edge'), record(-5, 'Newer'), record(-40, 'Older'), { exerciseName: 'Bad date', estimated1rm: 100, achievedAt: 'nope' }, record(-2, 'No estimate', 0)],
    TODAY, TZ, full(),
  );
  assert.deepEqual(rows.map((r) => r.exerciseName), ['Newer', 'Older', 'Edge']);
});

test('an empty history is an empty list, and a short one still lists its records with every figure saying why it is missing', () => {
  assert.deepEqual(beforeRecords([], TODAY, TZ, full()), []);
  const rows = beforeRecords([record(-10)], TODAY, TZ, { nights: [], counted: [], vitals: [], lifts: [] });
  assert.deepEqual(rowLines(rows[0]), [
    'Sleep that night: no sleep recorded',
    'HRV that morning: no HRV recorded',
    'Protein the day before: food log not marked complete',
    'Since your last session: no earlier session in the read',
  ]);
});

test('a read that failed says "not read" in every row, never "none"', () => {
  const rows = beforeRecords([record(-10)], TODAY, TZ, { nights: null, counted: null, vitals: null, lifts: null });
  assert.deepEqual(rowLines(rows[0]), [
    'Sleep that night: not read',
    'HRV that morning: not read',
    'Protein the day before: not read',
    'Since your last session: not read',
  ]);
});

test('sleep and food reach 56 days: an older record says it was not read this far back, HRV still reads', () => {
  const rows = beforeRecords([record(-70)], TODAY, TZ, { ...full(), vitals: [vitals(-70, 63)], lifts: [lift(-75)] });
  assert.deepEqual(rowLines(rows[0]), [
    'Sleep that night: not read this far back',
    'HRV that morning: 5% above your usual',
    'Protein the day before: not read this far back',
    'Since your last session: 5 days',
  ]);
  assert.equal(hrvNightsSpec.query.days, String(RECORD_DAYS + 1), 'the HRV read reaches the oldest record’s night');
});

test('HRV with no stored baseline says "no usual yet"; a flat night reads in line with it', () => {
  const rows = beforeRecords([record(-10), record(-30, 'Bench press', 90)], TODAY, TZ, { ...full(), vitals: [vitals(-10, 66, null), vitals(-30, 60)] });
  assert.equal(rows[0].hrv.text, 'no usual yet');
  assert.equal(rows[1].hrv.text, 'in line with your usual');
});

test('protein is only the day before’s when that day was marked complete', () => {
  const rows = beforeRecords([record(-10)], TODAY, TZ, { ...full(), counted: [counted(-11, 128, false)] });
  assert.equal(rows[0].protein.text, 'food log not marked complete');
  const nullProtein = beforeRecords([record(-10)], TODAY, TZ, { ...full(), counted: [counted(-11, null)] });
  assert.equal(nullProtein[0].protein.text, 'food log not marked complete');
});

test('a night marked partial is not counted as that night’s sleep', () => {
  const rows = beforeRecords([record(-10)], TODAY, TZ, { ...full(), nights: [{ ...night(-10), partialNightAt: '2026-12-04T08:00:00Z' }] });
  assert.equal(rows[0].sleep.text, 'night not counted (marked partial or still provisional)');
});

test('days since the last session counts from the session before the record’s day, and two records on one day keep their order', () => {
  const rows = beforeRecords([record(-10, 'Squat'), record(-10, 'Deadlift', 180)], TODAY, TZ, { ...full(), lifts: [lift(-10), lift(-10), lift(-11)] });
  assert.deepEqual(rows.map((r) => r.exerciseName), ['Squat', 'Deadlift']);
  assert.equal(rows[0].sinceSession.text, '1 day');
  assert.equal(sinceText(0), 'same day');
  assert.equal(sinceText(12), '12 days');
});

test('the record’s day is the local day: a record at 23:30 Brisbane time is that day’s, not the next UTC day’s', () => {
  const late: RecordInput = { exerciseName: 'Squat', estimated1rm: 140, achievedAt: `${day(-10)}T13:30:00.000Z` }; // 23:30 local on day -10
  assert.equal(beforeRecords([late], TODAY, TZ, full())[0].day, day(-10));
  const early: RecordInput = { ...late, achievedAt: `${day(-10)}T14:30:00.000Z` }; // 00:30 local on day -9
  assert.equal(beforeRecords([early], TODAY, TZ, full())[0].day, day(-9));
});

test('the Trial is in the hub, off, keeps no saved copy of its own, and offers no advice', () => {
  assert.ok(trialById('before-records'));
  assert.equal(defaultTrialState()['before-records'].on, false);
  assert.deepEqual(TRIAL_VIEWS['before-records']().map((v) => v.path), ['/api/nutrition/counted-days', '/api/sleep-sessions']);
  assert.equal(hrvNightsSpec.cache(), false, 'the HRV nights are held in memory only');
  const screen = readFileSync(new URL('../src/features/trials/screens/BeforeRecordsTrialScreen.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(screen, /you should|try to|recommend|aim for|better|worse/i);
  assert.match(screen, /accessible accessibilityLabel=\{rowLabel/);
});

test('two records with one name but different exercise ids are two rows with two keys', async () => {
  const { rowKey, beforeRecords } = await import('../src/features/trials/data/before-records.ts');
  const rows = beforeRecords(
    [{ ...record(-1, 'Press', 60), exerciseId: 'ex-a' }, { ...record(-1, 'Press', 70), exerciseId: 'ex-b' }],
    TODAY,
    TZ,
    { nights: null, counted: null, vitals: null, lifts: null },
  );
  assert.equal(rows.length, 2);
  assert.notEqual(rowKey(rows[0]!), rowKey(rows[1]!));
  assert.deepEqual(rows.map((r) => r.exerciseId).sort(), ['ex-a', 'ex-b']);
});
