import assert from 'node:assert/strict';
import { TRIALS_KEY } from '../src/features/trials/data/trial-state.ts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { ApiError } from '../src/features/account/api/client.ts';
import { TRIALS, trialById } from '../src/features/trials/registry.ts';
import { defaultTrialState, trialGate, trialMayRead } from '../src/features/trials/data/trial-state.ts';
import { TRIAL_VIEWS, forgetTrialViews } from '../src/features/trials/data/trial-resources.ts';
import { assignedToMeSpec, relationshipsSpec, type TrainerRelationshipRow } from '../src/features/trials/data/trainer-models.ts';
import { TrainerActions, TrainerRefusal, trainerRefusalText, withRefusalText } from '../src/features/trials/data/trainer-actions.ts';
import { noPeople, peopleGroups, revokeConfirm, revokeKind } from '../src/features/trials/data/trainer-view.ts';
import type { AccountConnection } from '../src/features/account/session.ts';

const id = (n: number) => `20000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const me = id(1);
const other = id(2);
const third = id(3);
const person = (userId: string | null, displayName: string | null) => ({ id: userId, displayName, name: null, avatar: null });
const row = (n: number, trainerId: string, traineeId: string | null, status: 'pending' | 'accepted' | 'revoked', who: string | null): TrainerRelationshipRow => ({
  id: id(100 + n),
  trainerId,
  traineeId,
  status,
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
  otherUser: person(traineeId === me ? trainerId : traineeId, who),
});
const refused = (status: number, message: string, extra: Partial<{ busy: boolean }> = {}) => {
  const error = new ApiError(status, undefined, undefined, undefined, true, message);
  error.busy = extra.busy ?? false;
  return error;
};

/** A small in-memory stand-in for the four trainer routes, answering as the real ones do. */
function fixture(userId = me, start: { asTrainer: TrainerRelationshipRow[]; asTrainee: TrainerRelationshipRow[] } = { asTrainer: [], asTrainee: [] }) {
  const values = new Map<string, string>();
  const storage = {
    get: async (k: string) => values.get(k) ?? null,
    set: async (k: string, v: string) => void values.set(k, v),
    remove: async (k: string) => void values.delete(k),
  };
  const state = { ...start, fail: null as unknown, failAfter: null as unknown, holdGet: null as Promise<void> | null, wrongAnswer: false, requests: [] as { method: string; path: string; body: unknown }[] };
  const connection: AccountConnection = {
    origin: 'https://example.com',
    userId,
    timezone: 'Australia/Brisbane',
    get: async (path) => {
      state.requests.push({ method: 'GET', path, body: undefined });
      if (path === '/api/trainer/relationships') {
        // What the server holds when the read starts, answered after any hold.
        const snapshot = { asTrainer: state.asTrainer, asTrainee: state.asTrainee };
        if (state.holdGet) await state.holdGet;
        return snapshot;
      }
      if (path === '/api/trainer/assigned-to-me') return { assignments: [] };
      return {};
    },
    post: async (path, body) => {
      state.requests.push({ method: 'POST', path, body });
      if (state.fail) throw state.fail;
      const created = row(9, userId, other, 'pending', 'FRIEND01');
      state.asTrainer = [...state.asTrainer, created];
      if (state.failAfter) throw state.failAfter;
      if (state.wrongAnswer) return { relationship: { ...created, trainerId: third } };
      return { message: 'If that account exists, the request was sent or is already there' };
    },
    patch: async (path, body) => {
      state.requests.push({ method: 'PATCH', path, body });
      if (state.fail) throw state.fail;
      const rowId = path.split('/').pop();
      const all = [...state.asTrainer, ...state.asTrainee];
      const found = all.find((item) => item.id === rowId)!;
      const status = (body as { action: string }).action === 'accept' ? 'accepted' : 'revoked';
      const changed = { ...found, status } as TrainerRelationshipRow;
      state.asTrainer = state.asTrainer.filter((item) => item.id !== rowId).concat(found.trainerId === userId ? [changed] : []);
      state.asTrainee = state.asTrainee.filter((item) => item.id !== rowId).concat(found.trainerId === userId ? [] : [changed]);
      if (state.failAfter) throw state.failAfter;
      return { relationship: changed };
    },
  } as AccountConnection;
  const resources = new WorkoutResources(storage, connection);
  return { resources, state, values, actions: new TrainerActions(resources), storage };
}
const writes = (f: ReturnType<typeof fixture>) => f.state.requests.filter((r) => r.method !== 'GET');

test('asking sends the trimmed email or code and shows the pending request', async () => {
  const f = fixture();
  await f.resources.load(relationshipsSpec);
  await f.actions.request('  friend01 ');
  assert.deepEqual(writes(f).map((r) => [r.method, r.path, r.body]), [['POST', '/api/trainer/relationships', { emailOrCode: 'friend01' }]]);
  const saved = f.resources.state(relationshipsSpec).data!;
  assert.equal(saved.asTrainer.length, 1);
  assert.equal(saved.asTrainer[0].status, 'pending');
  assert.equal(peopleGroups(saved, me).sent.length, 1);
});

test('the answer to a request is the one sentence the friend screen shows, whoever was asked (#4942)', async () => {
  const f = fixture();
  await f.resources.load(relationshipsSpec);
  assert.equal(await f.actions.request('friend01'), 'If that account exists, the request was sent or is already there');
});

test('a blank request is refused on the phone and nothing is sent', async () => {
  const f = fixture();
  await assert.rejects(f.actions.request('   '), TrainerRefusal);
  assert.equal(writes(f).length, 0);
});

test('every refusal of a request has its own plain words, and changes nothing', async () => {
  const cases: [unknown, RegExp][] = [
    [refused(400, 'You cannot train yourself'), /can’t ask yourself/],
    [refused(400, 'Invalid body'), /doesn’t look like an email or a friend code/],
    [refused(429, 'Too many requests. Please try again later.'), /Too many tries.*Nothing was changed/],
    [refused(401, 'Unauthorized'), /sign-in has run out/],
    [refused(409, 'busy', { busy: true }), /server was busy/],
  ];
  for (const [failure, words] of cases) {
    const f = fixture(me, { asTrainer: [row(1, me, other, 'accepted', 'Sam')], asTrainee: [] });
    await f.resources.load(relationshipsSpec);
    const before = JSON.stringify(f.resources.state(relationshipsSpec).data);
    f.state.fail = failure;
    await assert.rejects(withRefusalText('request', () => f.actions.request('FRIEND01')), words);
    assert.equal(JSON.stringify(f.resources.state(relationshipsSpec).data), before, 'the saved list is as it was');
    assert.equal(f.state.asTrainer.length, 1, 'and the server holds no new row');
  }
});

test('a request or a revoke whose answer is lost never says nothing changed, and the list is read again', async () => {
  for (const failure of [new Error('socket hang up'), refused(502, 'Bad gateway'), refused(500, 'Could not send that request')]) {
    // The server took the request; only its answer was lost.
    const f = fixture(me, { asTrainer: [], asTrainee: [] });
    await f.resources.load(relationshipsSpec);
    f.state.failAfter = failure;
    const err = await withRefusalText('request', () => f.actions.request('FRIEND01')).catch((e: Error) => e);
    assert.ok(err instanceof Error);
    assert.match(err.message, /Couldn’t confirm the request was sent.*may have gone through/);
    assert.doesNotMatch(err.message, /Nothing was (changed|sent)/);
    assert.equal(f.resources.state(relationshipsSpec).data!.asTrainer.length, 1, 'the re-read list shows the request the server made');

    const trainee = row(2, me, other, 'accepted', 'Sam');
    const g = fixture(me, { asTrainer: [trainee], asTrainee: [] });
    await g.resources.load(relationshipsSpec);
    g.state.failAfter = failure;
    const err2 = await withRefusalText('revoke', () => g.actions.respond('revoke', trainee)).catch((e: Error) => e);
    assert.match((err2 as Error).message, /Couldn’t confirm that went through/);
    assert.equal(g.resources.state(relationshipsSpec).data!.asTrainer[0].status, 'revoked', 'the re-read list shows it ended');
  }
});

test('after a lost answer the list is read fresh, not taken from a read that started before the write', async () => {
  const f = fixture(me, { asTrainer: [], asTrainee: [] });
  let release!: () => void;
  f.state.holdGet = new Promise<void>((resolve) => (release = resolve));
  const early = f.resources.load(relationshipsSpec, true); // started before the write; sees no rows
  // Wait until that read has reached the server, so what it answers predates the write.
  while (!f.state.requests.some((r) => r.method === 'GET')) await new Promise((r) => setTimeout(r, 0));
  f.state.failAfter = new Error('socket hang up');
  const attempt = f.actions.request('FRIEND01').catch((e: Error) => e);
  await new Promise((r) => setTimeout(r, 0));
  f.state.holdGet = null;
  release();
  await early;
  assert.ok((await attempt) instanceof Error);
  assert.equal(f.resources.state(relationshipsSpec).data!.asTrainer.length, 1, 'the saved list shows the request the server made');
});

test('a failure raised on the phone before sending says nothing changed', async () => {
  const f = fixture(me, { asTrainer: [], asTrainee: [] });
  f.state.fail = new Error('Sign in before contacting TrainingAi.');
  await assert.rejects(withRefusalText('request', () => f.actions.request('FRIEND01')), /signed out.*Nothing was changed/);
  const bad = { ...row(1, other, me, 'pending', 'Sam'), id: 'not-an-id' };
  await assert.rejects(withRefusalText('accept', () => f.actions.respond('accept', bad)), /isn’t one of your current requests/);
});

test('a gateway timeout is not called a refusal', async () => {
  const trainee = row(2, me, other, 'accepted', 'Sam');
  const f = fixture(me, { asTrainer: [trainee], asTrainee: [] });
  f.state.failAfter = new ApiError(408, undefined, undefined, undefined, false, undefined);
  const err = await withRefusalText('revoke', () => f.actions.respond('revoke', trainee)).catch((e: Error) => e);
  assert.match((err as Error).message, /Couldn’t confirm that went through/);
});

test('an answer in the old shape, after the request was sent, is not called "nothing changed"', async () => {
  const f = fixture(me, { asTrainer: [], asTrainee: [] });
  await f.resources.load(relationshipsSpec);
  f.state.wrongAnswer = true;
  const err = await withRefusalText('request', () => f.actions.request('FRIEND01')).catch((e: Error) => e);
  assert.match((err as Error).message, /Couldn’t confirm the request was sent/);
  assert.equal(f.resources.state(relationshipsSpec).data!.asTrainer.length, 1, 'and the list was read again');
});

test('only the person asked can accept; the trainer’s own attempt is never sent', async () => {
  const asked = row(1, me, other, 'pending', 'Sam');
  const f = fixture(me, { asTrainer: [asked], asTrainee: [] });
  await f.resources.load(relationshipsSpec);
  await assert.rejects(f.actions.respond('accept', asked), /Only the person being asked can accept/);
  await assert.rejects(f.actions.respond('decline', asked), /Only the person being asked can decline/);
  assert.equal(writes(f).length, 0);
});

test('accepting moves the request to the people who train you, and a refusal leaves it waiting', async () => {
  const incoming = row(2, other, me, 'pending', 'Coach Sam');
  const f = fixture(me, { asTrainer: [], asTrainee: [incoming] });
  await f.resources.load(relationshipsSpec);
  assert.equal(peopleGroups(f.resources.state(relationshipsSpec).data, me).incoming.length, 1);

  f.state.fail = refused(404, 'Request not found');
  await assert.rejects(withRefusalText('accept', () => f.actions.respond('accept', incoming)), /isn’t there any more.*Nothing was changed/);
  assert.equal(peopleGroups(f.resources.state(relationshipsSpec).data, me).incoming.length, 1, 'still waiting');

  f.state.fail = null;
  await f.actions.respond('accept', incoming);
  assert.deepEqual(writes(f).at(-1), { method: 'PATCH', path: `/api/trainer/relationships/${incoming.id}`, body: { action: 'accept' } });
  const groups = peopleGroups(f.resources.state(relationshipsSpec).data, me);
  assert.equal(groups.incoming.length, 0);
  assert.equal(groups.trainers.length, 1);
});

test('declining and revoking send the revoke action, from either side, pending or accepted', async () => {
  const incoming = row(2, other, me, 'pending', 'Coach Sam');
  const training = row(3, me, third, 'accepted', 'Jo');
  const trainedBy = row(4, other, me, 'accepted', 'Coach Sam');
  const f = fixture(me, { asTrainer: [training], asTrainee: [incoming, trainedBy] });
  await f.resources.load(relationshipsSpec);
  await f.actions.respond('decline', incoming);
  await f.actions.respond('revoke', training);
  await f.actions.respond('revoke', trainedBy);
  assert.deepEqual(writes(f).map((r) => r.body), [{ action: 'revoke' }, { action: 'revoke' }, { action: 'revoke' }]);
  const groups = peopleGroups(f.resources.state(relationshipsSpec).data, me);
  assert.equal(noPeople(groups), true, 'a revoked row is not listed');
});

test('a refused revoke keeps the person listed', async () => {
  const training = row(3, me, third, 'accepted', 'Jo');
  const f = fixture(me, { asTrainer: [training], asTrainee: [] });
  await f.resources.load(relationshipsSpec);
  f.state.fail = refused(404, 'Relationship not found');
  await assert.rejects(withRefusalText('revoke', () => f.actions.respond('revoke', training)), /already ended.*Nothing was changed/);
  assert.equal(peopleGroups(f.resources.state(relationshipsSpec).data, me).trainees.length, 1);
});

test('a row that is not the viewer’s, or is already revoked, is refused before anything is sent', async () => {
  const f = fixture();
  await assert.rejects(f.actions.respond('revoke', row(5, other, third, 'accepted', 'x')), /isn’t one of your current requests/);
  await assert.rejects(f.actions.respond('revoke', row(6, me, third, 'revoked', 'x')), /isn’t one of your current requests/);
  assert.equal(writes(f).length, 0);
});

test('an answer that names another account is refused', async () => {
  const f = fixture();
  f.state.fail = null;
  const connection = f.resources.connection as unknown as { post: () => Promise<unknown> };
  connection.post = async () => ({ relationship: row(7, other, third, 'pending', 'x') });
  // Still refused (nothing from it is saved), and worded as unconfirmed: it was sent.
  await assert.rejects(withRefusalText('request', () => f.actions.request('FRIEND01')), /Couldn’t confirm the request was sent/);
});

test('each revoke has its own confirm, naming what it ends and what it leaves', () => {
  assert.equal(revokeKind(row(1, me, other, 'pending', 'x'), me), 'cancel');
  assert.equal(revokeKind(row(1, other, me, 'pending', 'x'), me), 'decline');
  assert.equal(revokeKind(row(1, me, other, 'accepted', 'x'), me), 'stop-training');
  assert.equal(revokeKind(row(1, other, me, 'accepted', 'x'), me), 'stop-being-trained');
  assert.match(revokeConfirm('stop-training', 'Jo').message, /already sent stay in their account/);
  assert.match(revokeConfirm('stop-being-trained', 'Sam').message, /already sent stay yours/);
  assert.match(revokeConfirm('cancel', 'Jo').confirm, /Cancel request/);
  assert.match(revokeConfirm('decline', 'Sam').confirm, /Decline/);
});

test('the lists name only the signed-in account’s own side', () => {
  const data = {
    asTrainer: [row(1, me, other, 'accepted', 'Sam'), row(2, third, other, 'accepted', 'Not mine'), row(3, me, third, 'revoked', 'Gone')],
    asTrainee: [row(4, other, me, 'pending', 'Coach'), row(5, other, third, 'accepted', 'Not mine either')],
  };
  const groups = peopleGroups(data, me);
  assert.deepEqual(groups.trainees.map((r) => r.otherUser.displayName), ['Sam']);
  assert.deepEqual(groups.incoming.map((r) => r.otherUser.displayName), ['Coach']);
  assert.equal(groups.trainers.length + groups.sent.length, 0);
  assert.equal(noPeople(peopleGroups(data, null)), true, 'with no account, nothing is anyone’s');
});

test('another account on the same phone sees none of it', async () => {
  const one = fixture(me, { asTrainer: [row(1, me, other, 'accepted', 'Sam')], asTrainee: [] });
  await one.resources.load(relationshipsSpec);
  assert.equal(peopleGroups(one.resources.state(relationshipsSpec).data, me).trainees.length, 1);
  // The second account has its own resources and its own storage scope; its connection answers for it.
  const two = fixture(third);
  assert.equal(two.resources.state(relationshipsSpec).data, null, 'nothing is shown before it reads');
  await two.resources.load(relationshipsSpec);
  assert.equal(noPeople(peopleGroups(two.resources.state(relationshipsSpec).data, third)), true);
  // Even if the first account's rows were handed to the second, they are not its own.
  assert.equal(noPeople(peopleGroups(one.resources.state(relationshipsSpec).data, third)), true);
  const screen = readFileSync(join(import.meta.dirname, '../src/app/App.tsx'), 'utf8');
  assert.match(screen, /<TrialScreenView\s+key=\{accountKey\}/, 'the screen is rebuilt when the account changes');
});

test('the trial is in the hub, off by default, and its saved views leave when it is turned off', async () => {
  const entry = trialById('people-training');
  assert.ok(entry, 'registered');
  assert.equal(entry.name, 'Training others');
  assert.equal(entry.screen, 'more-trial-trainer');
  assert.equal(TRIALS.filter((t) => t.id === 'people-training').length, 1);
  assert.equal(trialGate(defaultTrialState(), 'people-training'), 'off');
  assert.equal(trialMayRead(trialGate(defaultTrialState(), 'people-training')), false, 'off asks for nothing');
  assert.deepEqual(TRIAL_VIEWS['people-training']().map((v) => v.path).sort(), [assignedToMeSpec.path, relationshipsSpec.path].sort());

  const f = fixture(me, { asTrainer: [row(1, me, other, 'accepted', 'Sam')], asTrainee: [] });
  const keyed = f.storage as typeof f.storage & { keys?: (prefix: string) => Promise<string[]> };
  keyed.keys = async (prefix) => [...f.values.keys()].filter((key) => key.startsWith(prefix));
  f.values.set(TRIALS_KEY, JSON.stringify({ 'people-training': { on: true, lastOpened: null, verdict: null, note: '' } }));
  const resources = new WorkoutResources(keyed, f.resources.connection);
  await resources.load(relationshipsSpec);
  await resources.load(assignedToMeSpec);
  const saved = () => [...f.values.keys()].filter((key) => key.includes('/api/trainer/'));
  assert.equal(saved().length, 2, 'both views are saved on the phone while the trial is on');
  await forgetTrialViews(resources, 'people-training');
  assert.deepEqual(saved(), [], 'turned off, no saved copy of another person is left');
});

test('plain-words text exists for every act and status the routes answer', () => {
  for (const act of ['request', 'accept', 'decline', 'revoke', 'assign'] as const) {
    for (const status of [400, 401, 403, 404, 409, 413, 429, 500]) {
      const text = trainerRefusalText(refused(status, 'x'), act);
      assert.ok(text.length > 20 && !/forbidden|unauthorized|not found/i.test(text), `${act} ${status}: ${text}`);
    }
  }
});

test('the request button says what it sends, and the field says where the code is (#4713)', async () => {
  const { REQUEST_BUTTON, REQUEST_FIELD_HINT } = await import('../src/features/trials/data/trainer-view.ts');
  assert.equal(REQUEST_BUTTON, 'Send trainee request');
  assert.match(REQUEST_FIELD_HINT, /More screen, under Profile/);
});
