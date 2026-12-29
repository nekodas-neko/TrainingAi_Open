// #4943 item 2: a relationship the other person ended takes its notes and kept sends off the phone, on the server's
// explicit answer and on nothing else. The real pruner, the real reader and its real saved copies; made-up people.
import { TRIALS_KEY } from '../src/features/trials/data/trial-state.ts';
import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
import { TRAINER_NOTES_KEY } from '../src/features/trials/data/trainer-notes.ts';
import { SENT_RECORD_KEY } from '../src/features/trials/data/sent-record.ts';
import { assignBodyFor } from '../src/features/programs/send/assign-program.ts';
import { relationshipsSpec } from '../src/features/trials/data/trainer-models.ts';
import { WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { programSpec } from '../src/features/workouts/data/models.ts';
import { ApiError } from '../src/features/account/api/client.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control, hostResources, phone, userId } from './fixtures/trials-trainer-stubs.ts';

const NOW = Date.UTC(2026, 11, 22, 2, 0, 0); // local midday, Sydney
beforeEach(() => mock.timers.enable({ apis: ['Date'], now: NOW }));
afterEach(() => mock.timers.reset());

const stubs = here('./trials-trainer-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const dom = await loadDom([
  {
    from: src('data/useTrainerStoresPrune.ts'),
    to: stubs,
    specifiers: ['../../../core/storage/StorageProvider', '../../account/AccountProvider', '../../workouts/data/WorkoutDataProvider'],
  },
]);
const { TrainerStoresPruner } = await import('../src/features/trials/data/useTrainerStoresPrune.ts');
const { clearHeldTrialStored } = await import('../src/features/trials/data/useTrialStored.ts');

const ME = 'user-a'; // the stub account reader's user
const HELD = '/api/trainer/relationships/held';
const R1 = '10000000-0000-4000-8000-000000000001';
const R2 = '10000000-0000-4000-8000-000000000002';
const SAM = '00000000-0000-4000-8000-000000000011';
const ARO = '00000000-0000-4000-8000-000000000012';
const FIRST = '2026-09-01T00:00:00.000Z';
const AGAIN = '2026-12-01T00:00:00.000Z';
const rel = (id: string, traineeId: string, since = FIRST) => ({
  id,
  trainerId: ME,
  traineeId,
  status: 'accepted' as const,
  createdAt: FIRST,
  updatedAt: since,
  otherUser: { id: traineeId, displayName: 'Test Person', name: null, avatar: null },
});
const note = (text: string) => ({ note: text, reviewOn: null });
const pid = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const source = programSpec.schema.parse({
  programs: [{ id: pid(1), userId: ME, name: 'Strength 4-day', isActive: false, sessions: [{ id: pid(2), programId: pid(1), name: 'Day A', position: 0, exercises: [{ id: pid(3), sessionId: pid(2), exerciseName: 'Squat', position: 0 }] }] }],
}).programs[0]!;
const sent = [{ at: '2026-09-20T02:00:00.000Z', programId: source.id, body: assignBodyFor(source) }];

type State = { id: string; state: 'active' | 'ended'; since: string | null };
const active = (id: string, since: string | null = FIRST): State => ({ id, state: 'active', since });
const ended = (id: string): State => ({ id, state: 'ended', since: null });

/** The server as the phone sees it: the relationships list, and the answer about held ids. */
const server = {
  list: [] as ReturnType<typeof rel>[],
  offline: false,
  asked: [] as { id: string; otherUserId: string | null }[][],
  releasePut: null as null | (() => void),
  held: (ids: string[]): unknown => ({ userId: ME, relationships: ids.map((id) => active(id)) }),
};
const scoped = {
  get: async (key: string) => phone.get(key) ?? null,
  set: async (key: string, value: string) => void phone.set(key, value),
  remove: async (key: string) => void phone.delete(key),
  keys: async (prefix: string) => [...phone.keys()].filter((key) => key.startsWith(prefix)),
};
const connection = {
  origin: 'https://example.test',
  userId: ME,
  timezone: 'Australia/Sydney',
  get: async () => {
    if (server.offline) throw new TypeError('Network request failed');
    return { asTrainer: server.list, asTrainee: [] };
  },
  put: () => new Promise<void>((done) => (server.releasePut = done)),
  post: async (path: string, body: { relationships: { id: string; otherUserId: string | null }[] }) => {
    assert.equal(path, HELD);
    server.asked.push(body.relationships);
    return server.held(body.relationships.map((r) => r.id));
  },
};

let mounts = 0;
let resources: WorkoutResources;
const settle = () => dom.act(async () => dom.wait(30));
/** A new run of the app over the same phone. */
async function launch() {
  resources?.flushWrites();
  clearHeldTrialStored();
  resources = new WorkoutResources(scoped as never, connection as never);
  hostResources.current = resources;
  await dom.act(async () => dom.root.render(dom.h(TrainerStoresPruner, { key: (mounts += 1) })));
}
const read = async () => {
  await dom.act(async () => resources.load(relationshipsSpec, true));
  await settle();
};
const keys = (key: string) => Object.keys(JSON.parse(phone.get(key) ?? '{}')).sort();
const write = (ids: string[]) => {
  phone.set(TRAINER_NOTES_KEY, JSON.stringify(Object.fromEntries(ids.map((id) => [id, note('Left off at week 3')]))));
  phone.set(SENT_RECORD_KEY, JSON.stringify(Object.fromEntries(ids.map((id) => [id, sent]))));
};
const kept = (ids: string[]) => {
  assert.deepEqual(keys(TRAINER_NOTES_KEY), ids);
  assert.deepEqual(keys(SENT_RECORD_KEY), ids);
};

/** Both people accepted and listed, a note and a send kept for each. */
async function start() {
  server.list = [rel(R1, SAM), rel(R2, ARO)];
  // The list is saved on the phone only while Training others is on (#5083).
  phone.set(TRIALS_KEY, JSON.stringify({ 'people-training': { on: true, lastOpened: null, verdict: null, note: '' } }));
  await launch();
  await read();
  write([R1, R2]);
}

beforeEach(async () => {
  phone.clear();
  control.down = false;
  userId.current = ME;
  server.offline = false;
  server.asked = [];
  server.held = (ids) => ({ userId: ME, relationships: ids.map((id) => active(id)) });
  hostResources.current = null;
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

for (const how of ['revoked by the trainee', 'revoked by the trainer on another device', 'the trainee’s account deleted']) {
  test(`${how}: the note and kept sends for that person alone leave the phone`, async () => {
    await start();
    server.list = [rel(R2, ARO)];
    server.held = (ids) => ({ userId: ME, relationships: ids.map((id) => (id === R1 ? ended(id) : active(id))) });
    await read();
    kept([R2]);
    assert.equal(
      server.asked.at(-1)!.find((r) => r.id === R1)!.otherUserId,
      SAM,
      'the person is named even once unlisted: a missing account is how a deletion is told',
    );
  });
}

test('still accepted: everything is kept, including for a person the list leaves out', async () => {
  await start();
  await read();
  server.list = [];
  await read();
  kept([R1, R2]);
  assert.ok(server.asked.length > 0);
});

test('an id the server cannot prove ended, as for another user’s relationship, keeps its entries', async () => {
  await start();
  server.held = (ids) => ({ userId: ME, relationships: ids.map((id) => active(id, null)) });
  await read();
  kept([R1, R2]);
});

const failures: [string, (ids: string[]) => unknown][] = [
  ['a server error', () => Promise.reject(new ApiError(500, 'down'))],
  ['a timeout', () => Promise.reject(Object.assign(new Error('timed out'), { name: 'AbortError' }))],
  ['offline', () => Promise.reject(new TypeError('Network request failed'))],
  ['an answer that skips an id', () => ({ userId: ME, relationships: [ended(R1)] })],
  ['an answer about another account', (ids) => ({ userId: 'user-b', relationships: ids.map(ended) })],
  ['an unreadable answer', (ids) => ({ userId: ME, relationships: ids.map((id) => ({ id, state: 'gone' })) })],
];
for (const [name, held] of failures) {
  test(`${name} deletes nothing`, async () => {
    await start();
    server.held = held;
    await read();
    assert.ok(server.asked.length > 0, 'the question was asked');
    kept([R1, R2]);
  });
}

test('the check does not wait behind a pending write, and expires nothing', async () => {
  await start();
  let release!: () => void;
  const pending = resources.write('PUT', '/api/anything', {});
  await settle();
  release = server.releasePut!;
  const expired: string[][] = [];
  const stop = resources.subscribeInvalidation((paths) => expired.push(paths));
  server.held = (ids) => ({ userId: ME, relationships: ids.map((id) => (id === R1 ? ended(id) : active(id))) });
  await read();
  kept([R2]);
  assert.deepEqual(expired, []);
  stop();
  release?.();
  await pending;
});

test('a saved copy of the list asks nothing and deletes nothing', async () => {
  await start();
  await read();
  server.asked = [];
  server.offline = true;
  server.held = (ids) => ({ userId: ME, relationships: ids.map(ended) });
  await launch();
  await read();
  assert.equal(resources.state(relationshipsSpec).saved, true, 'what is shown is the saved copy');
  assert.equal(server.asked.length, 0);
  kept([R1, R2]);
});

test('accepted again under the same id, the end never seen: the old note and sends go, new ones stay', async () => {
  await start();
  server.list = [rel(R1, SAM, AGAIN), rel(R2, ARO)];
  server.held = (ids) => ({ userId: ME, relationships: ids.map((id) => active(id, id === R1 ? AGAIN : FIRST)) });
  await read();
  kept([R2]);
  write([R1, R2]);
  await read();
  kept([R1, R2]);
});

test('accepted again while nothing was kept for the person: what is written afterwards stays', async () => {
  server.list = [rel(R1, SAM)];
  await launch();
  await read();
  server.list = [rel(R1, SAM, AGAIN)];
  await read();
  write([R1]);
  server.held = (ids) => ({ userId: ME, relationships: ids.map((id) => active(id, AGAIN)) });
  await read();
  kept([R1]);
});
