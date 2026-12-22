import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { FOLLOW_NOTE, followRows, followWeeks, programSessionsSpec, scheduledInWeek, sentWhen } from '../src/features/trials/data/programme-follow.ts';
import type { ReceivedAssignment } from '../src/features/trials/data/trainer-models.ts';
import { TRIAL_VIEWS, forgetTrialViews } from '../src/features/trials/data/trial-resources.ts';
import { trialById } from '../src/features/trials/registry.ts';

const TZ = 'Australia/Brisbane';
const TODAY = '2026-12-15';
const assignment = (n: number, over: Partial<ReceivedAssignment> = {}): ReceivedAssignment => ({
  assignmentId: `a${n}`,
  programId: `p${n}`,
  name: '4-week strength',
  isActive: false,
  assignedAt: '2026-12-12T02:00:00.000Z',
  trainer: { id: 't1', displayName: 'Sam Test', name: null, avatar: null },
  ...over,
});

test('a full history: newest first, each row says who sent what, when, and whether it is on', () => {
  const rows = followRows(
    [
      assignment(1, { assignedAt: '2026-11-01T02:00:00.000Z', name: 'Base block' }),
      assignment(2, { isActive: true }),
      assignment(3, { assignedAt: '2026-12-15T01:00:00.000Z', name: 'Deload week', trainer: { id: 't2', displayName: null, name: 'Lee Test', avatar: null } }),
    ],
    [],
    'me',
    TZ,
    TODAY,
  );
  assert.deepEqual(rows.map((r) => r.key), ['a3', 'a2', 'a1']);
  assert.equal(rows[0].title, 'From Lee Test, Deload week');
  assert.equal(rows[0].line, 'Sent today, not active.');
  assert.equal(rows[1].line, 'Sent 3 days ago, active.');
  assert.equal(rows[2].line, 'Sent 44 days ago, not active.');
  assert.equal(rows[1].spoken, 'From Sam Test, 4-week strength. Sent 3 days ago, active.');
});

test('a short history and an empty one', () => {
  assert.equal(followRows([assignment(1)], undefined, 'me', TZ, TODAY).length, 1);
  assert.deepEqual(followRows([], [], 'me', TZ, TODAY), []);
});

test('the phone’s own copy can say it is on, but only the account’s own copy counts', () => {
  const mine = followRows([assignment(1)], [{ id: 'p1', userId: 'me', isActive: true }], 'me', TZ, TODAY);
  assert.equal(mine[0].active, true);
  const other = followRows([assignment(1)], [{ id: 'p1', userId: 'someone-else', isActive: true }], 'me', TZ, TODAY);
  assert.equal(other[0].active, false, 'a programme of another account is never matched');
  const resolved = followRows([assignment(1)], [{ id: 'local-1', userId: 'me', isActive: true }], 'me', TZ, TODAY, (id) => (id === 'p1' ? 'local-1' : id));
  assert.equal(resolved[0].active, true, 'a programme the phone still names locally is found');
});

test('the day it was sent is the local day, so a late-evening send near midnight is not moved', () => {
  assert.equal(sentWhen('2026-12-14', TODAY), 'yesterday');
  assert.equal(sentWhen('2026-12-15', TODAY), 'today');
  assert.equal(sentWhen('2026-12-16', TODAY), 'today', 'a stamp ahead of this clock reads as today');
  // 2026-12-14 16:30 UTC is already 15 Dec in Brisbane.
  assert.equal(followRows([assignment(1, { assignedAt: '2026-12-14T16:30:00.000Z' })], [], 'me', TZ, TODAY)[0].line, 'Sent today, not active.');
});

test('the note says how sessions are counted and no longer says they are not', () => {
  assert.doesNotMatch(FOLLOW_NOTE, /not counted yet/);
  assert.match(FOLLOW_NOTE, /own schedule/);
  assert.match(FOLLOW_NOTE, /Only you see this/);
});

// 2026-12-15 is a Tuesday; its week starts Monday 14 Dec. Weeks before: 7 Dec, 30 Nov.
const weekly = { type: 'weekly' as const, days: [{ dayOfWeek: 0 }, { dayOfWeek: 2 }, { dayOfWeek: 4 }] };
const done = (date: string, programId = 'p1') => ({ date, programId, programSessionId: `s-${date}` });
const activeProgram = (over: Record<string, unknown> = {}) => [{ id: 'p1', userId: 'me', isActive: true, schedule: weekly, startedAt: '2026-11-30', ...over }];

test('weeks since it was made active, each against the schedule, with a total over the weeks that are over', () => {
  const sessions = [done('2026-11-30'), done('2026-12-02'), done('2026-12-07'), done('2026-12-08'), done('2026-12-10'), done('2026-12-14')];
  const [row] = followRows([assignment(1, { assignedAt: '2026-11-28T02:00:00.000Z' })], activeProgram(), 'me', TZ, TODAY, undefined, sessions);
  assert.equal(row.summary, '5 of 6 scheduled sessions done since your first session');
  assert.deepEqual(row.weeks.map((w) => w.text), ['Week of 30 Nov: 2 of 3', 'Week of 7 Dec: 3 of 3', 'Week of 14 Dec: 1 of 3 so far']);
  assert.equal(row.weeks[2].current, true);
  assert.match(row.spoken, /5 of 6 scheduled sessions done since your first session\./);
});

test('the first week counts only the days from the day it was made active', () => {
  assert.equal(scheduledInWeek(weekly, 0), 3);
  assert.equal(scheduledInWeek(weekly, 1), 2, 'Tue to Sun holds Wed and Fri of Mon/Wed/Fri');
  assert.equal(scheduledInWeek(weekly, 5), 0);
  assert.equal(scheduledInWeek({ type: 'rotation', restAfterN: 3 }, 0), 5);
  assert.equal(scheduledInWeek({ type: 'rotation', restAfterN: 3 }, 4), 3);
  const w = followWeeks([done('2026-12-10')], new Set(['p1']), weekly, '2026-12-09', TODAY);
  assert.deepEqual(w.weeks.map((x) => [x.done, x.scheduled]), [[1, 2], [0, 3]]);
});

test('only this program’s sessions count, and only since it was active', () => {
  const sessions = [done('2026-12-08', 'p2'), done('2026-12-09', 'p1'), done('2026-11-20', 'p1'), done('2026-12-16', 'p1')];
  const w = followWeeks(sessions, new Set(['p1']), weekly, '2026-12-07', TODAY);
  assert.equal(w.done, 1, 'another program’s session, one before it was active and one after today are left out');
});

test('a program never made active shows arrival only, whatever sessions exist', () => {
  const [row] = followRows([assignment(1)], [{ id: 'p1', userId: 'me', isActive: false, schedule: weekly }], 'me', TZ, TODAY, undefined, [done('2026-12-14')]);
  assert.equal(row.summary, null);
  assert.deepEqual(row.weeks, []);
  assert.equal(row.line, 'Sent 3 days ago, not active.');
});

test('no sessions read yet, or no copy on the phone, shows arrival and active only', () => {
  const [unread] = followRows([assignment(1, { isActive: true })], activeProgram(), 'me', TZ, TODAY);
  assert.equal(unread.summary, null);
  assert.deepEqual(unread.weeks, []);
  const [nocopy] = followRows([assignment(1, { isActive: true })], [], 'me', TZ, TODAY, undefined, [done('2026-12-14')]);
  assert.deepEqual(nocopy.weeks, []);
});

test('a program with no schedule lists the sessions per week without a target', () => {
  const [row] = followRows([assignment(1, { assignedAt: '2026-12-08T02:00:00.000Z' })], activeProgram({ schedule: null, startedAt: null }), 'me', TZ, TODAY, undefined, [done('2026-12-09'), done('2026-12-10')]);
  assert.equal(row.summary, null);
  assert.deepEqual(row.weeks.map((w) => w.text), ['Week of 7 Dec: 2 sessions', 'Week of 14 Dec: 0 sessions so far']);
});

test('the phone’s own program id is matched when it names the program differently', () => {
  const resolve = (id: string) => (id === 'p1' ? 'local-1' : id);
  const [row] = followRows([assignment(1, { assignedAt: '2026-12-08T02:00:00.000Z', isActive: true })], activeProgram({ id: 'local-1', startedAt: null }), 'me', TZ, TODAY, resolve, [done('2026-12-09', 'local-1')]);
  assert.equal(row.weeks[0].done, 1);
});

test('a program sent before the 120 days read counts from its first session inside them', () => {
  const sessions = [done('2026-08-01'), done('2026-09-02'), done('2026-09-04')];
  const [row] = followRows([assignment(1, { assignedAt: '2026-01-02T02:00:00.000Z', isActive: true })], activeProgram({ startedAt: null }), 'me', TZ, TODAY, undefined, sessions);
  // 1 Aug is outside the window read, so the first session counted is 2 Sep (week of 31 Aug).
  assert.ok(row.summary?.startsWith('2 of '));
  assert.equal(row.weeks.length, 6, 'the latest six weeks are listed');
  assert.equal(row.weeks.at(-1)!.current, true);
});

test('sent weeks before the person began it: counting starts at their first session, not the send day (#4815)', () => {
  // Sent on 2 Nov, nothing recorded about the day it was switched on, first session on 23 Nov.
  const sessions = [done('2026-11-23'), done('2026-11-25'), done('2026-11-27'), done('2026-11-30')];
  const [row] = followRows([assignment(1, { assignedAt: '2026-11-02T02:00:00.000Z', isActive: true })], activeProgram({ startedAt: null }), 'me', TZ, TODAY, undefined, sessions);
  assert.equal(row.weeks[0].weekStart, '2026-11-23', 'the three weeks before it began are not counted as missed');
  assert.match(row.summary ?? '', /^4 of \d+ scheduled sessions done since your first session$/);
});

test('an active program with no session yet says so, with no weeks (#4815)', () => {
  const [row] = followRows([assignment(1, { assignedAt: '2026-12-01T02:00:00.000Z', isActive: true })], activeProgram({ startedAt: null }), 'me', TZ, TODAY, undefined, []);
  assert.equal(row.summary, 'No sessions finished against it yet');
  assert.deepEqual(row.weeks, []);
});

test('the read is your own finished sessions, held in memory only', () => {
  assert.equal(programSessionsSpec.path, '/api/trials/program-sessions');
  assert.deepEqual(programSessionsSpec.query, { days: '120' });
  assert.equal(programSessionsSpec.cache(), false);
  assert.ok(programSessionsSpec.schema.safeParse({ sessions: [{ date: '2026-12-14', programId: 'p1', programSessionId: 's1' }] }).success);
  assert.ok(!programSessionsSpec.schema.safeParse({ sessions: [{ date: '2026-12-14' }] }).success);
});

const dir = join(import.meta.dirname, '../src/features/trials');
const read = (path: string) => readFileSync(join(dir, path), 'utf8');

test('it is a Trial in the hub, reads only your own lists, forgets its view when off and shows nothing to a trainer', async () => {
  assert.equal(trialById('program-follow')?.screen, 'more-trial-program-follow');
  assert.deepEqual(TRIAL_VIEWS['program-follow'](), [{ path: '/api/trainer/assigned-to-me' }]);
  let forgotten: { path: string }[] = [];
  await forgetTrialViews({ forgetViews: async (views) => void (forgotten = views as { path: string }[]) }, 'program-follow');
  assert.deepEqual(forgotten, [{ path: '/api/trainer/assigned-to-me' }]);
  forgotten = [{ path: 'untouched' }];
  await forgetTrialViews({ forgetViews: async (views) => void (forgotten = views as { path: string }[]) }, 'program-follow', ['training-others']);
  assert.deepEqual(forgotten, [{ path: 'untouched' }], 'the received list is shared with Training others, which stays on, so nothing is forgotten');
  const screen = read('screens/ProgramFollowTrialScreen.tsx');
  assert.match(screen, /useTrialResource\(assignedToMeSpec, gate\)/);
  assert.match(screen, /useTrialResource\(programSessionsSpec, gate\)/);
  assert.doesNotMatch(screen + read('data/programme-follow.ts'), /relationshipsSpec|traineeId|asTrainer|\/api\/trainer\/trainees|\.write\(|\.post\(|\bfetch\(/, 'no trainer-side read or send');
  assert.match(read('../../app/trial-screens.ts'), /'more-trial-program-follow': \(\) =>/);
});
