import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PIPELINE_NOTE, pipelineRow, programsUnreadableLine, trainerRows, waitingRequests } from '../src/features/trials/data/trainee-pipeline.ts';
import type { SentProgram } from '../src/features/trials/data/programs-sent.ts';
import type { TrainerRelationshipRow } from '../src/features/trials/data/trainer-models.ts';

// #4840 Trainee pipeline: the stage each person has reached and how long ago, and the requests waiting on you. Made-up people.
const TZ = 'Australia/Brisbane';
const TODAY = '2026-12-16';
const UUID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ME = UUID(1);
/** A local-midday time `days` before TODAY, so the day is the same in the account's zone and in UTC. */
const ago = (days: number) => new Date(Date.UTC(2026, 11, 16 - days, 2, 0, 0)).toISOString();
const rel = (n: number, name: string | null, over: Partial<TrainerRelationshipRow> = {}): TrainerRelationshipRow => ({
  id: UUID(100 + n),
  trainerId: ME,
  traineeId: UUID(n),
  status: 'accepted',
  createdAt: ago(9),
  updatedAt: ago(8),
  otherUser: { id: UUID(n), displayName: name, name: null, avatar: null },
  ...over,
});
const sent = (n: number, over: Partial<SentProgram> = {}): SentProgram => ({ assignmentId: `a${n}`, programId: `p${n}`, name: 'Block', isActive: false, assignedAt: ago(5), ...over });
const row = (r: TrainerRelationshipRow, programs: SentProgram[] | null) => pipelineRow(r, programs, TZ, TODAY);

test('each stage reads as the furthest one reached, with how long ago each step was', () => {
  assert.equal(row(rel(2, 'Jo Test', { status: 'pending', traineeId: null, updatedAt: ago(12), createdAt: ago(12) }), null).line, 'asked 12 days ago, waiting.');
  assert.equal(row(rel(2, 'Jo Test'), []).line, 'asked 9 days ago, accepted, last changed 8 days ago.');
  assert.equal(row(rel(2, 'Jo Test'), [sent(1)]).line, 'asked 9 days ago, accepted, last changed 8 days ago, program sent 5 days ago, off.');
  assert.equal(row(rel(2, 'Priya Test'), [sent(1, { isActive: true })]).line, 'asked 9 days ago, accepted, last changed 8 days ago, program sent 5 days ago, on.');
  assert.deepEqual(
    ['asked', 'accepted', 'sent', 'on'],
    [
      row(rel(2, 'A', { status: 'pending' }), null).stage,
      row(rel(2, 'A'), []).stage,
      row(rel(2, 'A'), [sent(1)]).stage,
      row(rel(2, 'A'), [sent(1, { isActive: true })]).stage,
    ],
  );
});

test('the latest program sent sets the program-sent age, and any program being on makes the row on', () => {
  const programs = [sent(1, { assignedAt: ago(30), isActive: true }), sent(2, { assignedAt: ago(2) })];
  assert.equal(row(rel(2, 'Priya Test'), programs).line, 'asked 9 days ago, accepted, last changed 8 days ago, program sent 2 days ago, on.');
});

test('today and yesterday are said as words, not "0 days ago"', () => {
  assert.equal(row(rel(2, 'A', { status: 'pending', createdAt: ago(0) }), null).line, 'asked today, waiting.');
  assert.equal(row(rel(2, 'A', { status: 'pending', createdAt: ago(1) }), null).line, 'asked yesterday, waiting.');
});

test('an ended relationship reads "ended" with no reason and no stages', () => {
  const ended = row(rel(2, 'Sam Test', { status: 'revoked' }), [sent(1)]);
  assert.equal(ended.line, 'ended.');
  assert.equal(ended.stage, 'ended');
  assert.equal(ended.spoken, 'Sam Test: ended.');
});

test('a date that cannot be read is said, not turned into days', () => {
  assert.equal(row(rel(2, 'A', { status: 'pending', createdAt: 'not a date' }), null).line, 'asked, date unknown, waiting.');
});

test('a row is one TalkBack stop, "name: what", and speaks no account id', () => {
  const shown = row(rel(2, 'Priya Test'), [sent(1)]);
  assert.equal(shown.spoken, `Priya Test: ${shown.line}`);
  assert.doesNotMatch(JSON.stringify([shown.name, shown.line, shown.spoken]), /0000/);
  assert.equal(row(rel(2, null), []).name, 'Someone');
});

test('one row per person: asked, ended and asked again shows once, by the latest request', () => {
  const older = rel(2, 'Priya Test', { id: UUID(150), status: 'revoked', createdAt: ago(40), updatedAt: ago(30) });
  const newer = rel(2, 'Priya Test', { id: UUID(151), status: 'pending', createdAt: ago(3), updatedAt: ago(3) });
  const people = trainerRows([older, newer, rel(3, 'Jo Test', { createdAt: ago(20) })], ME);
  assert.deepEqual(people.map((r) => r.id), [UUID(151), UUID(103)], 'newest request first');
});

test('a row that does not name this account as the trainer is never shown as yours', () => {
  const stranger = rel(2, 'Priya Test', { trainerId: UUID(77) });
  assert.deepEqual(trainerRows([stranger], ME), []);
  assert.deepEqual(trainerRows([rel(2, 'A')], null), [], 'no signed-in account, no rows');
  assert.deepEqual(trainerRows(undefined, ME), []);
});

test('a trainee sees only the requests still waiting on them, newest first', () => {
  const mine = (n: number, name: string, over: Partial<TrainerRelationshipRow> = {}) =>
    rel(n, name, { trainerId: UUID(n), traineeId: ME, status: 'pending', createdAt: ago(3), otherUser: { id: UUID(n), displayName: name, name: null, avatar: null }, ...over });
  const lines = waitingRequests(
    [mine(2, 'Sam Test'), mine(3, 'Kai Test', { createdAt: ago(0) }), mine(4, 'Ari Test', { status: 'accepted' }), mine(5, 'Lee Test', { status: 'revoked' })],
    ME,
    TZ,
    TODAY,
  ).map((request) => request.line);
  assert.deepEqual(lines, ['Kai Test asked to train you today.', 'Sam Test asked to train you 3 days ago.']);
  assert.deepEqual(waitingRequests([mine(2, 'Sam Test', { traineeId: UUID(9) })], ME, TZ, TODAY), [], 'another account’s request is not mine');
});

test('the note says nothing is asked, chased or sent', () => {
  assert.match(PIPELINE_NOTE, /Nothing here asks, reminds or messages anyone/);
  assert.match(programsUnreadableLine('Jo Test'), /Jo Test/);
});
