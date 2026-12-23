import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ChallengeSummary } from '../src/features/trials/data/friend-challenges.ts';
import { catchUpLine, catchUpSpoken, ofText, runningTeamWeeks, weekDates } from '../src/features/trials/data/team-week-lines.ts';

// The lines Challenges draws for a team week. The screen itself is rendered in trials-challenges-4612.test.ts.
const ID = (n: number) => `50000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const summary = (n: number, over: Partial<ChallengeSummary> = {}): ChallengeSummary => ({
  id: ID(n),
  metric: 'sessions',
  mode: 'team',
  target: 10,
  startsOn: '2026-12-07',
  endsOn: '2026-12-13',
  myState: 'accepted',
  finished: false,
  creatorId: null,
  creatorName: 'Test creator',
  isCreator: false,
  memberCount: 4,
  ...over,
});
test('the arithmetic: whole shares are exact, others are “under” the next whole number, and no person enters it', () => {
  const week = { total: 4, target: 10, daysLeft: 3, reached: false, memberCount: 3 };
  assert.equal(catchUpLine('sessions', week), '4 of 10 sessions with 3 days left: 6 to go, 2 a day.');
  assert.equal(catchUpLine('sessions', { ...week, total: 3 }), '3 of 10 sessions with 3 days left: 7 to go, under 3 a day.');
  assert.equal(catchUpLine('sessions', { ...week, total: 9, daysLeft: 2 }), '9 of 10 sessions with 2 days left: 1 to go, under 1 a day.');
  assert.equal(catchUpLine('sessions', { ...week, total: 0, daysLeft: 1 }), '0 of 10 sessions on the last day: 10 sessions to go today.');
  assert.equal(catchUpLine('sessions', { ...week, total: 10 }), '10 of 10 sessions: target reached.');
  assert.equal(ofText('sessions', 1, 1), '1 of 1 session');
  assert.equal(catchUpSpoken('sessions', { ...week, memberCount: 1 }), 'Team week, 1 person. 4 of 10 sessions with 3 days left: 6 to go, 2 a day.');
  assert.equal(weekDates('2026-11-28', '2026-12-04'), '28 Nov to 4 Dec');
  assert.equal(runningTeamWeeks([summary(1), summary(2, { finished: true }), summary(3, { mode: 'compete' }), summary(4, { myState: 'invited' })]).length, 1);
});
