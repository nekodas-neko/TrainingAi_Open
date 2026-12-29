import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import type { AssignProgramBody } from '@trainingai/shared/validation/trainer';
import { ApiError } from '../src/features/account/api/client.ts';
import { OUTCOME_TEXT, SEND_MAX_PEOPLE, classifyFailure, locksPerson, sendToSeveral, type SendResult } from '../src/features/trials/data/send-several.ts';
import { assignBodyFor } from '../src/features/programs/send/assign-program.ts';
import { TrainerActions } from '../src/features/trials/data/trainer-actions.ts';
import { type TrainerRelationshipRow } from '../src/features/trials/data/trainer-models.ts';
import { programSpec, type SavedProgram } from '../src/features/workouts/data/models.ts';

const ME = 'user-1';
const T = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NOW = Date.UTC(2026, 11, 17, 2, 0, 0); // local midday, Sydney
beforeEach(() => mock.timers.enable({ apis: ['Date'], now: NOW }));
afterEach(() => mock.timers.reset());

const row = (n: number, name: string, over: Record<string, unknown> = {}) =>
  ({
    id: `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    trainerId: ME,
    traineeId: T(n),
    status: 'accepted',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    otherUser: { id: T(n), displayName: name, name: null, avatar: null },
    ...over,
  }) as unknown as TrainerRelationshipRow;
const pid = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
function program(name = 'Strength 4-day', n = 1): SavedProgram {
  return programSpec.schema.parse({
    programs: [
      {
        id: pid(n),
        userId: ME,
        name,
        isActive: false,
        sessions: [{ id: pid(n * 100 + 10), programId: pid(n), name: 'Day A', position: 0, exercises: [{ id: pid(n * 100 + 20), sessionId: pid(n * 100 + 10), exerciseName: 'Squat', position: 0 }] }],
      },
    ],
  }).programs[0]!;
}
const BODY = (): AssignProgramBody => assignBodyFor(program());

/** A TrainerActions over resources whose writes the test answers per trainee, and which never overlap. */
function harness(reply: (traineeId: string, call: number) => Promise<unknown>) {
  const log: string[] = [];
  let inFlight = 0;
  let overlap = 0;
  const resources = {
    connection: { userId: ME },
    write: async (_method: string, path: string) => {
      inFlight += 1;
      overlap = Math.max(overlap, inFlight);
      const id = path.split('/')[4]!;
      log.push(id);
      try {
        return await reply(id, log.filter((x) => x === id).length);
      } finally {
        inFlight -= 1;
      }
    },
    invalidate: () => undefined,
    load: async () => undefined,
  };
  return { actions: new TrainerActions(resources as never), log, overlap: () => overlap };
}
const ok = async () => ({ ok: true, assignmentId: 'a-1' });
const conflict = () => new ApiError(409, undefined, undefined, undefined, true, 'A program with that name already exists');

async function run(args: { people: TrainerRelationshipRow[]; reply: Parameters<typeof harness>[0]; current?: (id: string) => TrainerRelationshipRow | null; prior?: Record<string, SendResult>; sent?: string[] }) {
  const { actions, log, overlap } = harness(args.reply);
  const results: Record<string, SendResult> = {};
  await sendToSeveral({
    actions,
    recipients: args.people,
    body: BODY(),
    prior: args.prior,
    current: args.current ?? ((id) => args.people.find((p) => p.traineeId === id) ?? null),
    onResult: (id, result) => void (results[id] = result),
    onSent: (person) => void args.sent?.push(person.traineeId!),
  });
  return { results, log, overlap: overlap(), actions };
}

test('(a) three people, one revoked in between: two sent, one “not accepted”, and nothing is sent to the revoked one', async () => {
  const people = [row(2, 'Aroha Test'), row(3, 'Sam Test'), row(4, 'Kai Test')];
  const sent: string[] = [];
  const out = await run({ people, reply: ok, sent, current: (id) => (id === T(3) ? null : (people.find((p) => p.traineeId === id) ?? null)) });
  assert.deepEqual(out.log, [T(2), T(4)], 'nothing was sent to the revoked person, and nothing queued for later');
  assert.equal(out.results[T(2)]!.text, 'Sent');
  assert.equal(out.results[T(3)]!.text, 'Not accepted any more');
  assert.equal(out.results[T(4)]!.text, 'Sent');
  assert.deepEqual(sent, [T(2), T(4)], 'only the two that were answered with a success are recorded');
  assert.equal(out.overlap, 1, 'one write at a time');
});

test('a revoke the server reports (403 or 404) is the same “not accepted”, and the rest still go', async () => {
  const people = [row(2, 'Aroha Test'), row(3, 'Sam Test'), row(4, 'Kai Test')];
  const out = await run({ people, reply: async (id) => (id === T(2) ? Promise.reject(new ApiError(403, 'Forbidden')) : ok()) });
  assert.equal(out.results[T(2)]!.outcome, 'not-accepted');
  assert.deepEqual([out.results[T(3)]!.outcome, out.results[T(4)]!.outcome], ['sent', 'sent']);
});

test('(b) a 409 on one person does not stop the rest', async () => {
  const people = [row(2, 'Aroha Test'), row(3, 'Sam Test'), row(4, 'Kai Test')];
  const sent: string[] = [];
  const out = await run({ people, sent, reply: async (id) => (id === T(2) ? Promise.reject(conflict()) : ok()) });
  assert.equal(out.results[T(2)]!.text, 'Already has a program with that name');
  assert.deepEqual([out.results[T(3)]!.outcome, out.results[T(4)]!.outcome], ['sent', 'sent']);
  assert.deepEqual(sent, [T(3), T(4)], 'a refused send is not recorded');
});

test('any other refusal says so for that person and the rest still go', async () => {
  const people = [row(2, 'Aroha Test'), row(3, 'Sam Test')];
  const out = await run({ people, reply: async (id) => (id === T(2) ? Promise.reject(new ApiError(400, 'styleId is wrong')) : ok()) });
  assert.equal(out.results[T(2)]!.outcome, 'refused');
  assert.match(out.results[T(2)]!.text, /couldn’t take this program/);
  assert.equal(out.results[T(3)]!.outcome, 'sent');
});

test('(c) an unanswered send is “check before sending again”, is not recorded, and is not repeated by a second run', async () => {
  const people = [row(2, 'Aroha Test'), row(3, 'Sam Test')];
  const sent: string[] = [];
  const first = await run({ people, sent, reply: async (id) => (id === T(2) ? Promise.reject(new TypeError('network down')) : ok()) });
  assert.equal(first.results[T(2)]!.text, 'No answer: check before sending again');
  assert.deepEqual(sent, [T(3)]);
  const again = await run({ people, prior: first.results, reply: ok });
  assert.deepEqual(again.log, [], 'a second tap sends nothing to someone sent, or someone with no answer');
  // A 500 is no answer either, and the same guard holds.
  const five = await run({ people: [row(2, 'Aroha Test')], reply: async () => Promise.reject(new ApiError(500, 'Server error')) });
  assert.equal(five.results[T(2)]!.outcome, 'no-answer');
});

test('an unanswered send that is later refused as “already exists” is read as the earlier one going through', async () => {
  const people = [row(2, 'Aroha Test')];
  const shared = harness(async (_id, call) => (call === 1 ? Promise.reject(new TypeError('network down')) : Promise.reject(conflict())));
  const body = BODY();
  const first: Record<string, SendResult> = {};
  await sendToSeveral({ actions: shared.actions, recipients: people, body, current: () => people[0]!, onResult: (id, r) => void (first[id] = r) });
  assert.equal(first[T(2)]!.outcome, 'no-answer');
  const second: Record<string, SendResult> = {};
  await sendToSeveral({ actions: shared.actions, recipients: people, body, current: () => people[0]!, onResult: (id, r) => void (second[id] = r) });
  assert.equal(second[T(2)]!.outcome, 'exists');
});

test('at most 10 people go in one run, and a person with no usable id is skipped', async () => {
  const people = Array.from({ length: 12 }, (_, n) => row(n + 2, `Person ${n}`));
  const out = await run({ people: [...people, row(40, 'No id', { traineeId: null })], reply: ok });
  assert.equal(out.log.length, SEND_MAX_PEOPLE);
});

test('a failure while keeping the record never stops the rest or changes what happened', async () => {
  const people = [row(2, 'Aroha Test'), row(3, 'Sam Test')];
  const { actions } = harness(ok);
  const results: Record<string, SendResult> = {};
  await sendToSeveral({
    actions,
    recipients: people,
    body: BODY(),
    current: (id) => people.find((p) => p.traineeId === id) ?? null,
    onResult: (id, r) => void (results[id] = r),
    onSent: () => {
      throw new Error('disk full');
    },
  });
  assert.deepEqual([results[T(2)]!.outcome, results[T(3)]!.outcome], ['sent', 'sent']);
});

test('after “too many tries” nobody else is sent to: the rest are marked not sent and can be ticked again later', async () => {
  const people = [row(2, 'Aroha Test'), row(3, 'Sam Test'), row(4, 'Kai Test')];
  const { results, log } = await run({ people, reply: async (id) => (id === T(3) ? Promise.reject(new ApiError(429, 'x')) : ok()) });
  assert.deepEqual(log, [T(2), T(3)], 'the third person was never sent to');
  assert.equal(results[T(2)]!.outcome, 'sent');
  assert.equal(results[T(3)]!.outcome, 'refused');
  assert.match(results[T(3)]!.text, /Too many tries/);
  assert.deepEqual(results[T(4)], { outcome: 'refused', text: 'Not sent: too many tries, try later' });
  assert.equal(locksPerson(results[T(4)]), false, 'a person who was not sent to is not locked');
});

test('classifyFailure words each case the way the screen shows it', () => {
  assert.equal(classifyFailure(new ApiError(404, 'x')).text, OUTCOME_TEXT['not-accepted']);
  assert.equal(classifyFailure(new ApiError(409, undefined, undefined, undefined, true, 'Something else')).outcome, 'refused');
  assert.equal(classifyFailure(new Error('boom')).outcome, 'no-answer');
});
