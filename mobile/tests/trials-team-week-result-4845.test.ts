import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ChallengeSummary } from '../src/features/trials/data/friend-challenges.ts';
import { finishedTeamWeeks, resultText } from '../src/features/trials/data/team-week-lines.ts';

// The lines Challenges draws for a team week. The screen itself is rendered in trials-challenges-4612.test.ts.
const ID = (n: number) => `60000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const summary = (n: number, over: Partial<ChallengeSummary> = {}): ChallengeSummary => ({
  id: ID(n),
  metric: 'sessions',
  mode: 'team',
  target: 10,
  startsOn: '2026-12-07',
  endsOn: '2026-12-13',
  myState: 'accepted',
  finished: true,
  creatorId: null,
  creatorName: 'Test creator',
  isCreator: false,
  memberCount: 4,
  ...over,
});
test('the text: reached or not, and a target met exactly', () => {
  const c = summary(1);
  const week = { total: 10, target: 10, daysLeft: 0, reached: true, memberCount: 1 };
  assert.equal(resultText(c, week), 'Team week, 7 to 13 Dec: 10 of 10 sessions, 1 person. Reached.');
  assert.equal(resultText(c, { ...week, total: 9, reached: false }), 'Team week, 7 to 13 Dec: 9 of 10 sessions, 1 person. Not reached.');
  assert.deepEqual(finishedTeamWeeks([summary(1), summary(2, { finished: false })]).map((w) => w.id), [ID(1)]);
});
