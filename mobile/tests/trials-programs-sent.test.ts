import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { NO_TRAINEES_LINE, SENT_NOTE, askableTrainees, sentBlock, sentProgramsSpec, type SentProgram } from '../src/features/trials/data/programs-sent.ts';
import type { TrainerRelationshipRow } from '../src/features/trials/data/trainer-models.ts';
import { TRIAL_VIEWS, forgetTrialViews } from '../src/features/trials/data/trial-resources.ts';
import { trialById } from '../src/features/trials/registry.ts';

const TZ = 'Australia/Brisbane';
const TODAY = '2026-12-16';
const UUID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const trainee = (n: number, displayName: string | null, over: Partial<TrainerRelationshipRow> = {}): TrainerRelationshipRow => ({
  id: UUID(100 + n),
  trainerId: UUID(1),
  traineeId: UUID(n),
  status: 'accepted',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  otherUser: { id: UUID(n), displayName, name: null, avatar: null },
  ...over,
});
const program = (n: number, over: Partial<SentProgram> = {}): SentProgram => ({
  assignmentId: `a${n}`,
  programId: `p${n}`,
  name: 'Strength 4-day',
  isActive: false,
  sessionCount: 4,
  assignedAt: '2026-11-05T02:00:00.000Z',
  ...over,
});

test('a full history: newest first, each line says what, how long ago and whether it is on', () => {
  const block = sentBlock(
    trainee(2, 'Priya Test'),
    [program(1), program(2, { name: 'Deload week', isActive: true, sessionCount: 1, assignedAt: '2026-12-07T02:00:00.000Z' })],
    TZ,
    TODAY,
  );
  assert.deepEqual(block.lines, ['Deload week, 1 session, sent 9 days ago, on.', 'Strength 4-day, 4 sessions, sent 41 days ago, off.']);
  assert.equal(block.summary, 'Last sent 9 days ago.');
  assert.equal(block.spoken, 'Priya Test. Last sent 9 days ago. Deload week, 1 session, sent 9 days ago, on. Strength 4-day, 4 sessions, sent 41 days ago, off.');
});

test('a trainee with nothing sent says so, beside one who has had programs', () => {
  const none = sentBlock(trainee(3, 'Jo Test'), [], TZ, TODAY);
  assert.deepEqual(none.lines, []);
  assert.equal(none.summary, 'Nothing sent to Jo Test yet.');
  const some = sentBlock(trainee(2, 'Priya Test'), [program(1)], TZ, TODAY);
  assert.equal(some.summary, 'Last sent 41 days ago.');
});

test('a program sent in the evening before local midnight is counted on the local day', () => {
  // 15 Dec 16:30 UTC is already 16 Dec in Brisbane.
  const block = sentBlock(trainee(2, 'Priya Test'), [program(1, { assignedAt: '2026-12-15T16:30:00.000Z' })], TZ, TODAY);
  assert.equal(block.summary, 'Last sent today.');
});

test('a date that cannot be read is said, not turned into days', () => {
  const block = sentBlock(trainee(2, 'Priya Test'), [program(1, { assignedAt: 'not a date' })], TZ, TODAY);
  assert.equal(block.lines[0], 'Strength 4-day, 4 sessions, sent on a date that could not be read, off.');
  assert.equal(block.summary, 'Last sent date unknown.');
});

test('a trainee with no name falls back to a plain word, and no id is spoken', () => {
  const block = sentBlock(trainee(2, null), [program(1)], TZ, TODAY);
  assert.match(block.spoken, /^Someone\./);
  assert.doesNotMatch(JSON.stringify(block), /0000/);
});

test('only trainees with a usable id are asked about', () => {
  const rows = [trainee(2, 'A'), trainee(3, 'B', { traineeId: null }), trainee(4, 'C', { traineeId: 'not-an-id' })];
  assert.deepEqual(askableTrainees(rows).map((r) => r.otherUser.displayName), ['A']);
  assert.deepEqual(askableTrainees([]), [], 'a person who trains nobody has none');
  assert.match(NO_TRAINEES_LINE, /not training anyone/);
});

test('the per-trainee read is the trainer route, in memory only, and refuses a bad id', async () => {
  const spec = sentProgramsSpec(UUID(2));
  assert.equal(spec.path, `/api/trainer/trainees/${UUID(2)}/programs`);
  assert.equal(spec.cache(), false);
  assert.throws(() => sentProgramsSpec('../../etc'));
  assert.equal(spec.schema.safeParse({ programs: [{ assignmentId: 'a', programId: 'p', name: 'x', isActive: true, assignedAt: 'x' }] }).success, true, 'sessionCount is optional');
  assert.match(SENT_NOTE, /Nothing about how a trainee trains is read/);
});

test('switching it off forgets the relationships copy only when Training others is off too', async () => {
  assert.deepEqual(TRIAL_VIEWS['programs-sent'](), [{ path: '/api/trainer/relationships' }]);
  const forgot = async (stillOn: Parameters<typeof forgetTrialViews>[2]) => {
    const forgotten: unknown[] = [];
    await forgetTrialViews({ forgetViews: async (views) => void forgotten.push(...views) }, 'programs-sent', stillOn);
    return forgotten;
  };
  assert.equal((await forgot([])).length, 1);
  assert.equal((await forgot(['training-others'])).length, 0, 'Training others still reads it');
});

const dir = join(import.meta.dirname, '../src/features/trials');
const read = (path: string) => readFileSync(join(dir, path), 'utf8');

test('it is a Trial in the hub, reads only the two trainer routes and sends nothing', () => {
  const trial = trialById('programs-sent');
  assert.ok(trial);
  assert.equal(trial.screen, 'more-trial-programs-sent');
  assert.match(read('../../app/App.tsx'), /case 'more-trial-programs-sent':/);
  const screen = read('screens/ProgramsSentTrialScreen.tsx');
  for (const file of ['data/programs-sent.ts', 'screens/ProgramsSentTrialScreen.tsx']) {
    assert.doesNotMatch(read(file), /\.write\(|\.post\(|\bfetch\(|TrainerActions/, `${file} sends nothing`);
  }
  assert.equal([...screen.matchAll(/useTrialResource\(/g)].length, 2, 'the relationships list and one read per trainee');
  assert.match(screen, /error\s+title="Couldn’t load your trainees"[\s\S]*action="Retry"/);
  assert.match(screen, /Retry \$\{name\}/, 'a failed trainee has its own Retry and the others stay shown');
  assert.match(screen, /accessibilityLabel=\{block\.spoken\}/);
});
