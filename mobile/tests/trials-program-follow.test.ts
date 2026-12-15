import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { FOLLOW_NOTE, followRows, sentWhen } from '../src/features/trials/data/programme-follow.ts';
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

test('the note says sessions are not counted, so a missing count is never read as none done', () => {
  assert.match(FOLLOW_NOTE, /not counted yet/);
  assert.match(FOLLOW_NOTE, /Only you see this/);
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
  assert.doesNotMatch(screen + read('data/programme-follow.ts'), /relationshipsSpec|traineeId|asTrainer|\/api\/trainer\/trainees|\.write\(|\.post\(|\bfetch\(/, 'no trainer-side read or send');
  assert.match(read('../../app/App.tsx'), /case 'more-trial-program-follow':/);
});
