import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
import type { AssignProgramBody } from '@trainingai/shared/validation/trainer';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { damagedKey, isDamagedValue } from '../src/features/trials/data/damaged.ts';
import { ApiError } from '../src/features/account/api/client.ts';
import {
  BODY_MAX_BYTES,
  SENT_PER_PERSON,
  SENT_RECORD_KEY,
  bodyBytes,
  changeLine,
  compareBodies,
  parseRecord,
  pruneRecord,
  readRecord,
  withSend,
  type SentEntry,
} from '../src/features/trials/data/sent-record.ts';
import { assignBodyFor } from '../src/features/trials/data/trainer-assign.ts';
import { TrainerActions, TrainerRefusal } from '../src/features/trials/data/trainer-actions.ts';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { assignedToMeSpec } from '../src/features/trials/data/trainer-models.ts';
import { switchOffNoteFor } from '../src/features/trials/data/trial-switch.ts';
import { programSpec, type SavedProgram } from '../src/features/workouts/data/models.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { watchHeld } from '../src/features/trials/data/held-stored.ts';
import { control, gateQuiet, phone, reads, userId, gateNow, recorded, writes } from './fixtures/trials-trainer-stubs.ts';
import { sqliteFixture } from './storage-fixture.ts';

const A = '00000000-0000-4000-8000-000000000002';
const B = '00000000-0000-4000-8000-000000000003';
const ME = 'user-1';
const NOW = Date.UTC(2026, 11, 17, 2, 0, 0); // local midday, Sydney
beforeEach(() => mock.timers.enable({ apis: ['Date'], now: NOW }));
afterEach(() => mock.timers.reset());

const pid = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
/** A program of the trainer's own: `sessions` is [session name, exercise names]. */
function program(id: number, name: string, sessions: [string, string[]][]): SavedProgram {
  return programSpec.schema.parse({
    programs: [
      {
        id: pid(id),
        userId: ME,
        name,
        isActive: false,
        sessions: sessions.map(([sessionName, exercises], at) => ({
          id: pid(100 + at),
          programId: pid(id),
          name: sessionName,
          position: at,
          exercises: exercises.map((exerciseName, i) => ({ id: pid(200 + at * 10 + i), sessionId: pid(100 + at), exerciseName, position: i })),
        })),
      },
    ],
  }).programs[0]!;
}
const entryFor = (source: SavedProgram, at = '2026-11-20T02:00:00.000Z'): SentEntry => ({ at, programId: source.id!, body: assignBodyFor(source) });
const BASE = (): [string, string[]][] => [
  ['Day A', ['Squat', 'Leg curl']],
  ['Day B', ['Bench press', 'Row']],
  ['Day C', ['Deadlift']],
];

test('(a) a program edited after sending shows added, removed and renamed items by position and name', () => {
  const sent = assignBodyFor(program(1, 'Strength 4-day', BASE()));
  const edited = assignBodyFor(
    program(1, 'Strength 4-day', [
      ['Day A', ['Squat', 'Leg curl', 'Lunge']],
      ['Day B', ['Bench press', 'Dip', 'Fly']],
      ['Pull day', ['Deadlift']],
    ]),
  );
  const change = compareBodies(sent, edited);
  assert.deepEqual(change, {
    renamedTo: null,
    sessionsAdded: 0,
    sessionsRemoved: 0,
    renamedSessions: [{ position: 3, from: 'Day C', to: 'Pull day' }],
    exercisesAdded: 3,
    exercisesRemoved: 1,
  });
  assert.equal(changeLine(change), 'Since then in your version: 3 exercises added, 1 removed, session 3 renamed.');
  assert.equal(changeLine(compareBodies(sent, sent)), 'Your version is the same as what you sent.');
});

test('a whole session added or removed, a renamed program and a moved exercise are said once each', () => {
  const sent = assignBodyFor(program(1, 'Strength 4-day', BASE()));
  const shorter = assignBodyFor(program(1, 'Strength 5-day', BASE().slice(0, 2)));
  assert.equal(changeLine(compareBodies(sent, shorter)), 'Since then in your version: 1 session removed, program renamed to Strength 5-day.');
  const longer = assignBodyFor(program(1, 'Strength 4-day', [...BASE(), ['Day D', ['Press']]]));
  assert.equal(changeLine(compareBodies(sent, longer)), 'Since then in your version: 1 session added.');
  const moved = assignBodyFor(program(1, 'Strength 4-day', [['Day A', ['Leg curl', 'Squat']], ...BASE().slice(1)]));
  assert.equal(changeLine(compareBodies(sent, moved)), 'Your version is the same as what you sent.', 'order inside a session is not a change');
});

test('the record keeps the newest 3 per person, and a body over the route’s limit is never kept', () => {
  const source = program(1, 'Strength 4-day', BASE());
  let state = {};
  for (let n = 0; n < 5; n += 1) state = withSend(state, A, entryFor(source, `2026-11-${10 + n}T02:00:00.000Z`));
  const kept = (state as Record<string, SentEntry[]>)[A]!;
  assert.equal(kept.length, SENT_PER_PERSON);
  assert.equal(kept[0]!.at, '2026-11-14T02:00:00.000Z', 'newest first');
  const huge = { ...entryFor(source), body: { program: { ...assignBodyFor(source).program, name: 'x'.repeat(BODY_MAX_BYTES) } } } as SentEntry;
  assert.ok(bodyBytes(huge.body) > BODY_MAX_BYTES);
  const before = { [B]: [entryFor(source)] };
  assert.equal(withSend(before, B, huge), before, '(c) nothing is kept');
  assert.equal(bodyBytes({ a: 'é' }), '{"a":"é"}'.length + 1, 'bytes, not characters');
});

test('parseRecord drops a damaged entry alone and a person who is not accepted is pruned', () => {
  const source = program(1, 'Strength 4-day', BASE());
  const raw = JSON.stringify({ [A]: [entryFor(source), { at: 'nope', programId: 'x', body: {} }], [B]: 'broken', 'not-an-id': [entryFor(source)] });
  const state = parseRecord(raw);
  assert.deepEqual(Object.keys(state), [A]);
  assert.equal(state[A]!.length, 1);
  assert.equal(pruneRecord(state, new Set([A])), state);
  assert.deepEqual(pruneRecord(state, new Set([B])), {});
});

test('a damaged stored value throws, is copied, and is never written over', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const scoped = (await createLocalStorage(db.database)).account('https://example.com', 'one');
  await scoped.set(SENT_RECORD_KEY, '{"half');
  await assert.rejects(readRecord(scoped), (error) => isDamagedValue(error));
  assert.equal(await scoped.get(SENT_RECORD_KEY), '{"half');
  assert.equal(JSON.parse((await scoped.get(damagedKey(SENT_RECORD_KEY)))!)[0].raw, '{"half');
});

test('the Trial forgets nothing it typed on switch-off, and says so; its relationships view goes with it', () => {
  assert.match(switchOffNoteFor('what-i-sent'), /^Turning this off keeps /);
  assert.deepEqual(TRIAL_VIEWS['what-i-sent']().map((view) => view.path), ['/api/trainer/relationships', assignedToMeSpec.path]);
});

// ---- rendered ----
const stubs = here('./trials-trainer-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const UI = '../../../shared/ui';
const SCREEN = [UI, '../../../shared/theme/ThemeProvider', '../../workouts/WorkoutProvider', '../data/useTrials', '../data/useTrialResource', '../components/TrialOff', '../components/SaveFailedNote', '../components/InlineRetry'];
const dom = await loadDom([
  { from: src('data/useTrialStored.ts'), to: stubs, specifiers: ['../../../core/storage/StorageProvider', '../../account/AccountProvider'] },
  { from: src('data/useSentRecorder.ts'), to: stubs, specifiers: ['../../../core/storage/StorageProvider', '../../account/AccountProvider', './useTrials'] },
  { from: src('screens/WhatISentTrialScreen.tsx'), to: stubs, specifiers: SCREEN },
  { from: src('components/TrainerBuild.tsx'), to: stubs, specifiers: [UI, '../../../shared/theme/ThemeProvider', '../../workouts/data/useWorkoutAction', './InlineRetry'] },
  { from: src('components/StoredFailedCard.tsx'), to: stubs, specifiers: [UI] },
  { from: src('components/StartAgain.tsx'), to: stubs, specifiers: [UI] },
]);
const { WhatISentTrialScreen } = await import('../src/features/trials/screens/WhatISentTrialScreen.tsx');
const { TrainerBuild } = await import('../src/features/trials/components/TrainerBuild.tsx');
const { useSentRecorder } = await import('../src/features/trials/data/useSentRecorder.ts');
const { clearHeldTrialStored } = await import('../src/features/trials/data/useTrialStored.ts');

const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const settle = () => dom.act(async () => dom.wait(20));
let mounts = 0;
const mount = async (screen: unknown = WhatISentTrialScreen, props: Record<string, unknown> = {}) => {
  await dom.act(async () => dom.root.render(dom.h(screen, { key: (mounts += 1), onBack: () => {}, ...props })));
  await settle();
};
const person = (id: string, name: string, over: Record<string, unknown> = {}) => ({
  id,
  trainerId: ME,
  traineeId: id,
  status: 'accepted',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  otherUser: { id, displayName: name, name: null, avatar: null },
  ...over,
});
const listOf = (...rows: unknown[]) => reads.set('/api/trainer/relationships', { data: { asTrainer: rows, asTrainee: [] } });
const programsRead = (...list: SavedProgram[]) => reads.set('/api/workout-templates', { data: { programs: list } });
const theirs = (id: string, programs: unknown[]) => reads.set(`/api/trainer/trainees/${id}/programs`, { data: { programs } });

beforeEach(() => {
  phone.clear();
  reads.clear();
  recorded.length = 0;
  writes.length = 0;
  control.down = false;
  control.sets = 0;
  gateNow.current = 'on';
  userId.current = ME;
  clearHeldTrialStored();
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('several people: what was sent, what changed in your version, and whether it is still listed; this is not what they have now', async () => {
  const base = program(1, 'Strength 4-day', BASE());
  const now = program(1, 'Strength 4-day', [['Day A', ['Squat', 'Leg curl', 'Lunge']], ...BASE().slice(1, 2), ['Pull day', ['Deadlift']]]);
  phone.set(SENT_RECORD_KEY, JSON.stringify({ [A]: [entryFor(base)], [B]: [entryFor(base, '2026-11-25T02:00:00.000Z')] }));
  listOf(person(A, 'Aroha Test'), person(B, 'Sam Test'));
  programsRead(now);
  theirs(A, [{ assignmentId: 'x', programId: 'p', name: 'Strength 4-day', isActive: true, assignedAt: '2026-11-20T02:00:00.000Z' }]);
  theirs(B, []);
  await mount();
  assert.match(text(), /You sent Aroha Test Strength 4-day on 20 Nov\./);
  assert.match(text(), /Since then in your version: 1 exercise added, session 3 renamed\./);
  assert.match(text(), /Still listed in Aroha Test’s account, switched on\./);
  assert.match(text(), /You sent Sam Test Strength 4-day on 25 Nov\./);
  assert.match(text(), /No longer listed in Sam Test’s account\./);
  assert.ok(text().includes('This is what you sent, not what they have now'));
  assert.match(text(), /lost if the app is reinstalled/);
  const stops = [...doc().querySelectorAll('[data-stop]')].map((node) => node.getAttribute('aria-label'));
  assert.equal(stops.length, 2, 'one TalkBack stop per kept send');
  assert.match(stops[0]!, /^You sent Aroha Test Strength 4-day on 20 Nov\. Since then/);
});

test('one person with one send, and nobody with anything kept', async () => {
  const base = program(1, 'Strength 4-day', BASE());
  phone.set(SENT_RECORD_KEY, JSON.stringify({ [A]: [entryFor(base)] }));
  listOf(person(A, 'Aroha Test'));
  programsRead(base);
  theirs(A, []);
  await mount();
  assert.match(text(), /Your version is the same as what you sent\./);
  clearHeldTrialStored();
  phone.clear();
  await mount();
  assert.match(text(), /Nothing sent since this Trial was switched on/);
  listOf();
  clearHeldTrialStored();
  await mount();
  assert.match(text(), /not training anyone yet/);
});

test('a program no longer in your programs says there is nothing to compare, and a failed read of their list is a retry, not a guess', async () => {
  const base = program(1, 'Strength 4-day', BASE());
  phone.set(SENT_RECORD_KEY, JSON.stringify({ [A]: [entryFor(base)] }));
  listOf(person(A, 'Aroha Test'));
  programsRead();
  reads.set(`/api/trainer/trainees/${A}/programs`, { error: 'down' });
  await mount();
  assert.match(text(), /not in your programs any more, so there is nothing to compare/);
  assert.match(text(), /Couldn’t check which of these are still in Aroha Test’s account/);
  assert.doesNotMatch(text(), /Still listed|No longer listed/);
});

test('a relationship no longer listed: its record is not shown, and a read never deletes it (#4891)', async () => {
  const base = program(1, 'Strength 4-day', BASE());
  phone.set(SENT_RECORD_KEY, JSON.stringify({ [A]: [entryFor(base)], [B]: [entryFor(base)] }));
  listOf(person(A, 'Aroha Test'), person(B, 'Sam Test', { status: 'revoked' }));
  programsRead(base);
  theirs(A, []);
  await mount();
  assert.doesNotMatch(text(), /Sam Test/);
  assert.deepEqual(Object.keys(JSON.parse(phone.get(SENT_RECORD_KEY)!)), [A, B]);
});

test('a damaged stored value shows the failed-read card and is left alone', async () => {
  phone.set(SENT_RECORD_KEY, '{"half');
  listOf(person(A, 'Aroha Test'));
  await mount();
  assert.match(text(), /Couldn’t read what you saved/);
  assert.equal(phone.get(SENT_RECORD_KEY), '{"half');
});

test('“Delete what I kept” asks first, then removes every kept program', async () => {
  const base = program(1, 'Strength 4-day', BASE());
  phone.set(SENT_RECORD_KEY, JSON.stringify({ [A]: [entryFor(base)] }));
  listOf(person(A, 'Aroha Test'));
  programsRead(base);
  theirs(A, []);
  await mount();
  await dom.click('Delete what I kept');
  assert.ok(JSON.parse(phone.get(SENT_RECORD_KEY)!)[A], 'asking changes nothing');
  await dom.click('Delete what I kept');
  await settle();
  assert.equal(phone.has(SENT_RECORD_KEY), false, 'the emptied record is removed, not written over');
});

// The send path: nothing is recorded unless the send was answered with a success.
const ROW = person(A, 'Aroha Test') as unknown as import('../src/features/trials/data/trainer-models.ts').TrainerRelationshipRow;
const fakeActions = (outcome: () => Promise<unknown>) => ({ assign: async () => outcome() }) as unknown as InstanceType<typeof TrainerActions>;
async function sendOne(outcome: () => Promise<unknown>) {
  const source = program(1, 'Strength 4-day', BASE());
  await mount(TrainerBuild, {
    relationship: ROW,
    programs: [source],
    receivedProgramIds: [],
    loading: false,
    failed: false,
    onRetry: () => {},
    userId: ME,
    actions: fakeActions(outcome),
    onSent: (row: { traineeId: string | null }, _body: AssignProgramBody, programId: string) => void recorded.push({ traineeId: row.traineeId, programId }),
    onClose: () => {},
  });
  await dom.click('Review Strength 4-day for Aroha Test');
  await dom.click('Assign to Aroha Test');
  await settle();
}

test('(b) a send that succeeded is recorded once, with the trainer’s own program id', async () => {
  await sendOne(async () => ({ ok: true, assignmentId: 'a-1' }));
  assert.deepEqual(recorded, [{ traineeId: A, programId: pid(1) }]);
});

test('(b) a refused send and a send with no answer are not recorded', async () => {
  await sendOne(async () => {
    throw new ApiError(409, undefined, undefined, undefined, true, 'A program with that name already exists');
  });
  await sendOne(async () => {
    throw new TypeError('network down');
  });
  await sendOne(async () => {
    throw new TrainerRefusal('You can only send programs to someone who has accepted you.');
  });
  assert.deepEqual(recorded, []);
});

test('the recorder writes a success to its key, in order, and leaves a damaged value as it was', async () => {
  const source = program(1, 'Strength 4-day', BASE());
  const body = assignBodyFor(source);
  let record: ReturnType<typeof useSentRecorder> | null = null;
  const Probe = () => {
    record = useSentRecorder();
    return null;
  };
  await mount(Probe);
  // Told as every other writer of the key tells it, so a page already showing the record takes the send (#4943).
  const told: string[] = [];
  const unwatch = watchHeld((key) => told.push(key));
  record!(ROW, body, source.id!);
  record!(person(B, 'Sam Test') as never, body, source.id!);
  await settle();
  unwatch();
  assert.equal(told.filter((key) => key.endsWith(SENT_RECORD_KEY)).length, 2);
  const saved = JSON.parse(phone.get(SENT_RECORD_KEY)!);
  assert.deepEqual(Object.keys(saved).sort(), [A, B].sort());
  assert.deepEqual(saved[A][0].body, body);
  assert.equal(saved[A][0].at, new Date(NOW).toISOString());
  // Damaged: nothing is written over it.
  phone.set(SENT_RECORD_KEY, '{"half');
  record!(ROW, body, source.id!);
  await settle();
  assert.equal(phone.get(SENT_RECORD_KEY), '{"half');
  // Switched off: nothing is kept.
  phone.set(SENT_RECORD_KEY, '{}');
  gateQuiet.current = 'off';
  await mount(Probe);
  record!(ROW, body, source.id!);
  await settle();
  assert.equal(phone.get(SENT_RECORD_KEY), '{}');
  gateQuiet.current = 'on';
});
