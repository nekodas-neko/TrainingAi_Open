import assert from 'node:assert/strict';
import test from 'node:test';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { TOGETHER_DAYS, friendDays, ownDays, together } from '../src/features/trials/data/together-days.ts';

const TODAY = '2026-12-12';
const TZ = 'Australia/Brisbane'; // UTC+10, no daylight saving
const day = (offset: number) => shiftDateStr(TODAY, offset);
/** A session finished at local 18:00 on that day, as the feed sends it (UTC). */
const finished = (userId: string, date: string, extra: Record<string, unknown> = {}) => ({
  type: 'achievement',
  userId,
  occurredAt: new Date(`${date}T08:00:00.000Z`).toISOString(),
  eventKind: 'session',
  payload: { achievementName: 'Workout completed' },
  ...extra,
});
const mine = (...offsets: number[]) => Object.fromEntries(offsets.map((o) => [day(o), ['Push']]));

test('a full history: the days you both trained, as local days, and the one line', () => {
  const events = [
    finished('f1', day(-1)),
    finished('f1', day(-10)),
    finished('f1', day(-30)),
    finished('f1', day(-(TOGETHER_DAYS - 1))), // the 56th day counts
    finished('f1', day(-TOGETHER_DAYS)), // one day too old
    finished('f2', day(-1)), // another friend
    { ...finished('f1', day(-2)), eventKind: 'pr', type: 'pr', payload: { exerciseName: 'Squat' } }, // a record is not a session
    finished('f1', day(-3), { occurredAt: 'not a time' }),
  ];
  const friend = friendDays(events, 'f1', TODAY, TZ);
  assert.deepEqual([...friend].sort(), [day(-(TOGETHER_DAYS - 1)), day(-30), day(-10), day(-1)]);
  const own = ownDays({ ...mine(-1, -5, -10, -(TOGETHER_DAYS - 1), -TOGETHER_DAYS, 1), [day(-6)]: [] }, TODAY);
  assert.deepEqual([...own].sort(), [day(-(TOGETHER_DAYS - 1)), day(-10), day(-5), day(-1)], 'empty days, future days and old days are not days');
  const result = together(own, friend, 'Sam');
  assert.deepEqual(result.both, [day(-(TOGETHER_DAYS - 1)), day(-10), day(-1)]);
  assert.equal(result.line, 'Both trained on 3 of the last 56 days.');
  assert.equal(result.daysText, '11 Dec, 2 Dec, 18 Oct');
  assert.equal(result.yours, 4);
  assert.equal(result.theirs, 4);
});

test('a session is a local day in your zone, not the UTC date', () => {
  // 22:00 UTC on the 10th is 08:00 on the 11th in Brisbane.
  const late = { ...finished('f1', day(-2)), occurredAt: `${day(-2)}T22:00:00.000Z` };
  assert.deepEqual([...friendDays([late], 'f1', TODAY, TZ)], [day(-1)]);
  assert.deepEqual([...friendDays([late], 'f1', TODAY, 'UTC')], [day(-2)]);
  assert.deepEqual([...ownDays({ [day(-1).replaceAll('-', '/')]: ['Push'] }, TODAY)], [day(-1)], 'a slashed date is still that day');
});

test('a server that predates event kinds is read by the feed’s own wording', () => {
  const old = { type: 'achievement', userId: 'f1', occurredAt: finished('f1', day(-4)).occurredAt, payload: { achievementName: 'Workout completed' } };
  const badge = { type: 'achievement', userId: 'f1', occurredAt: finished('f1', day(-5)).occurredAt, payload: { achievementName: 'First Blood' } };
  assert.deepEqual([...friendDays([old, badge], 'f1', TODAY, TZ)], [day(-4)]);
});

test('a short history says N and no more; an empty one says none', () => {
  const short = together(ownDays(mine(-2), TODAY), friendDays([finished('f1', day(-2))], 'f1', TODAY, TZ), 'Sam');
  assert.equal(short.line, 'Both trained on 1 of the last 56 days.');
  assert.equal(short.daysText, '10 Dec');
  const none = together(ownDays({}, TODAY), friendDays([], 'f1', TODAY, TZ), 'Sam');
  assert.equal(none.line, 'Both trained on 0 of the last 56 days.');
  assert.equal(none.daysText, '');
  assert.equal(none.spoken, 'You and Sam. Both trained on 0 of the last 56 days. You trained on 0 days and Sam on 0 days.');
  assert.match(together(ownDays(mine(-2, -3), TODAY), friendDays([finished('f1', day(-2))], 'f1', TODAY, TZ), 'Sam').spoken, /1 of the last 56 days\. You trained on 2 days and Sam on 1 day\. Days: 10 Dec\.$/);
});
