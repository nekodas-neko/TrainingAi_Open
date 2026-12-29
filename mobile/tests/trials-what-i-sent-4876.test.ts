import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { damagedKey, isDamagedValue } from '../src/features/trials/data/damaged.ts';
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
import { assignBodyFor } from '../src/features/programs/send/assign-program.ts';
import { programSpec, type SavedProgram } from '../src/features/workouts/data/models.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { watchHeld } from '../src/features/trials/data/held-stored.ts';
import { gateQuiet, phone, userId } from './fixtures/trials-trainer-stubs.ts';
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

// ---- rendered ----
const stubs = here('./trials-trainer-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const dom = await loadDom([
  { from: src('data/useTrialStored.ts'), to: stubs, specifiers: ['../../../core/storage/StorageProvider', '../../account/AccountProvider'] },
  { from: src('data/useSentRecorder.ts'), to: stubs, specifiers: ['../../../core/storage/StorageProvider', '../../account/AccountProvider', './useTrials'] },
]);
const { useSentRecorder } = await import('../src/features/trials/data/useSentRecorder.ts');
const { clearHeldTrialStored } = await import('../src/features/trials/data/useTrialStored.ts');

const settle = () => dom.act(async () => dom.wait(20));
let mounts = 0;
const mount = async (probe: unknown) => {
  await dom.act(async () => dom.root.render(dom.h(probe, { key: (mounts += 1) })));
  await settle();
};
const person = (id: string, name: string) => ({
  id,
  trainerId: ME,
  traineeId: id,
  status: 'accepted',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  otherUser: { id, displayName: name, name: null, avatar: null },
});

beforeEach(() => {
  phone.clear();
  userId.current = ME;
  gateQuiet.current = 'on';
  clearHeldTrialStored();
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

const ROW = person(A, 'Aroha Test') as unknown as import('../src/features/trials/data/trainer-models.ts').TrainerRelationshipRow;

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
