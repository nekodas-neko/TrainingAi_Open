import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
import { NO_PIPELINE_LINE, PIPELINE_NOTE, pipelineRow, programsUnreadableLine, trainerRows, waitingRequests } from '../src/features/trials/data/trainee-pipeline.ts';
import { sentProgramsSpec, type SentProgram } from '../src/features/trials/data/programs-sent.ts';
import type { TrainerRelationshipRow } from '../src/features/trials/data/trainer-models.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { asked, gate, pull, reads, refreshed, userId } from './fixtures/trials-group-a-stubs.ts';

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

// ── the screen, rendered ──────────────────────────────────────────────────────────────────────────────────────
const stubs = here('./trials-group-a-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const dom = await loadDom([
  {
    from: src('screens/TraineePipelineTrialScreen.tsx'),
    to: stubs,
    specifiers: ['../../../shared/ui', '../../../shared/theme/ThemeProvider', '../../workouts/WorkoutProvider', '../data/useTrials', '../data/useTrialResource', '../components/TrialOff', '../components/InlineRetry'],
  },
]);
const { TraineePipelineTrialScreen } = await import('../src/features/trials/screens/TraineePipelineTrialScreen.tsx');
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const stops = () => [...doc().querySelectorAll('[data-stop]')].map((node) => node.getAttribute('aria-label'));
const mount = () => dom.act(async () => dom.root.render(dom.h(TraineePipelineTrialScreen, { onBack: () => {} })));
const RELATIONSHIPS = '/api/trainer/relationships';
const give = (asTrainer: unknown[], asTrainee: unknown[] = []) => reads.set(RELATIONSHIPS, { data: { asTrainer, asTrainee } });
const programsOf = (n: number) => sentProgramsSpec(UUID(n)).path;

beforeEach(() => {
  // The fixtures are days before TODAY, and the screen counts from the real clock (todayInTz): hold the clock at
  // local midday of TODAY, so the ages do not move with the day or the time the suite runs (#4855).
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 16, 2, 0, 0) });
  reads.clear();
  asked.length = 0;
  refreshed.length = 0;
  pull.current = null;
  gate.current = 'on';
  userId.current = ME;
});
afterEach(() => {
  mock.timers.reset();
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('rendered, full history: each person’s stage and age, an ended one as "ended", each row one TalkBack stop', async () => {
  give([rel(2, 'Priya Test'), rel(3, 'Jo Test', { status: 'pending', traineeId: null, createdAt: ago(12), updatedAt: ago(12) }), rel(4, 'Sam Test', { status: 'revoked' }), rel(5, 'Kai Test')]);
  reads.set(programsOf(2), { data: { programs: [{ ...sent(1, { isActive: true }) }] } });
  reads.set(programsOf(5), { data: { programs: [] } });
  await mount();
  assert.match(text(), /asked 9 days ago, accepted, last changed 8 days ago, program sent 5 days ago, on\./);
  assert.match(text(), /asked 12 days ago, waiting\./);
  assert.match(text(), /ended\./);
  assert.match(text(), /asked 9 days ago, accepted, last changed 8 days ago\./);
  assert.ok(stops().includes('Priya Test: asked 9 days ago, accepted, last changed 8 days ago, program sent 5 days ago, on.'));
  assert.ok(stops().includes('Jo Test: asked 12 days ago, waiting.'));
  assert.ok(stops().includes('Sam Test: ended.'));
  assert.doesNotMatch(text(), /0000-4000/, 'no account id is rendered');
});

test('rendered, short history: one request that is waiting', async () => {
  give([rel(3, 'Jo Test', { status: 'pending', traineeId: null, createdAt: ago(2), updatedAt: ago(2) })]);
  await mount();
  assert.match(text(), /Jo Test/);
  assert.match(text(), /asked 2 days ago, waiting\./);
  assert.doesNotMatch(text(), /Waiting on you/, 'no section for requests that are not there');
});

test('rendered, empty: no trainees and no requests gives one plain line', async () => {
  give([], []);
  await mount();
  assert.ok(text().includes(NO_PIPELINE_LINE));
  assert.doesNotMatch(text(), /Couldn’t load/);
});

test('rendered: a trainee sees the request waiting on them, and no stage rows', async () => {
  give([], [rel(2, 'Sam Test', { trainerId: UUID(2), traineeId: ME, status: 'pending', createdAt: ago(3) })]);
  await mount();
  assert.match(text(), /Waiting on you/);
  assert.match(text(), /Sam Test asked to train you 3 days ago\./);
  assert.doesNotMatch(text(), /People you train/);
  assert.ok(stops().includes('Sam Test asked to train you 3 days ago.'));
});

test('rendered: one trainee’s failed programs read leaves the others shown, and its Retry re-reads that one alone', async () => {
  give([rel(2, 'Priya Test'), rel(3, 'Jo Test')]);
  reads.set(programsOf(2), { data: { programs: [sent(1, { isActive: true })] } });
  reads.set(programsOf(3), { error: 'down' });
  await mount();
  assert.match(text(), /program sent 5 days ago, on\./, 'Priya’s row is complete');
  assert.ok(text().includes(programsUnreadableLine('Jo Test')));
  assert.match(text(), /Jo Test/);
  await dom.click('Retry Jo Test');
  assert.deepEqual(refreshed, [programsOf(3)]);
});

test('rendered: pull-to-refresh and the status Retry re-read the list and every accepted trainee’s programs', async () => {
  give([rel(2, 'Priya Test'), rel(3, 'Jo Test', { status: 'pending', traineeId: null })]);
  reads.set(programsOf(2), { data: { programs: [] } });
  await mount();
  assert.equal(refreshed.length, 0);
  await dom.act(async () => pull.current?.());
  assert.deepEqual([...refreshed].sort(), [RELATIONSHIPS, programsOf(2)].sort(), 'a request not yet accepted has no programs to re-read');
});

test('rendered: a failed list read shows the shared failed-read card with Retry', async () => {
  reads.set(RELATIONSHIPS, { error: 'down' });
  await mount();
  assert.match(text(), /Couldn’t load your trainees and requests/);
  await dom.click('Retry');
  assert.ok(refreshed.includes(RELATIONSHIPS));
});

test('rendered: off, it shows the off card and asks for nothing; on, it asks only for the two reads', async () => {
  gate.current = 'off';
  give([rel(2, 'Priya Test')]);
  await mount();
  assert.equal(asked.length, 0);
  assert.doesNotMatch(text(), /Priya Test/);
  gate.current = 'on';
  await mount();
  assert.deepEqual([...new Set(asked)].sort(), [RELATIONSHIPS, programsOf(2)].sort(), 'reads only; the stub has no way to send');
});
