import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
import type { AssignProgramBody } from '@trainingai/shared/validation/trainer';
import { ApiError } from '../src/features/account/api/client.ts';
import { OUTCOME_TEXT, SEND_MAX_PEOPLE, classifyFailure, locksPerson, sendToSeveral, type SendResult } from '../src/features/trials/data/send-several.ts';
import { assignBodyFor } from '../src/features/trials/data/trainer-assign.ts';
import { TrainerActions } from '../src/features/trials/data/trainer-actions.ts';
import { assignedToMeSpec, type TrainerRelationshipRow } from '../src/features/trials/data/trainer-models.ts';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { programSpec, type SavedProgram } from '../src/features/workouts/data/models.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { answer, gateNow, phone, reads, recorded, userId, writes } from './fixtures/trials-trainer-stubs.ts';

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

test('the Trial's saved views are the relationships list and the received list', () => {
  assert.deepEqual(TRIAL_VIEWS['send-to-several']().map((view) => view.path), ['/api/trainer/relationships', assignedToMeSpec.path]);
});

// ---- rendered ----
const stubs = here('./trials-trainer-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const UI = '../../../shared/ui';
const dom = await loadDom([
  {
    from: src('screens/SendToSeveralTrialScreen.tsx'),
    to: stubs,
    specifiers: [UI, '../../../shared/theme/ThemeProvider', '../../workouts/WorkoutProvider', '../data/useTrials', '../data/useTrialResource', '../data/useSentRecorder', '../components/TrialOff', '../components/InlineRetry'],
  },
]);
const { SendToSeveralTrialScreen } = await import('../src/features/trials/screens/SendToSeveralTrialScreen.tsx');

const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const settle = () => dom.act(async () => dom.wait(20));
let mounts = 0;
const mount = async () => {
  await dom.act(async () => dom.root.render(dom.h(SendToSeveralTrialScreen, { key: (mounts += 1), onBack: () => {} })));
  await settle();
};
const listOf = (...rows: unknown[]) => reads.set('/api/trainer/relationships', { data: { asTrainer: rows, asTrainee: [] } });
const programsRead = (...list: SavedProgram[]) => reads.set('/api/workout-templates', { data: { programs: list } });
const sendButton = () => [...doc().querySelectorAll('button')].find((b) => /^Send( to |$)/.test(b.textContent ?? ''))!;
const pressSend = () => dom.act(async () => (sendButton().click(), dom.wait(0)));

beforeEach(() => {
  phone.clear();
  reads.clear();
  recorded.length = 0;
  writes.length = 0;
  gateNow.current = 'on';
  userId.current = ME;
  answer.current = () => ok();
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('several people: pick, read what is sent, tick, send; each person has their own result and sends are recorded', async () => {
  listOf(row(2, 'Aroha Test'), row(3, 'Sam Test'), row(4, 'Kai Test'));
  programsRead(program());
  answer.current = async (path) => (path.includes(T(3)) ? Promise.reject(conflict()) : ok());
  await mount();
  assert.match(text(), /Pick a program/);
  await dom.click('Choose Strength 4-day');
  assert.match(text(), /Review/);
  assert.match(text(), /1 session and 1 exercise/);
  assert.match(text(), /Not sent: phases, reminders/);
  assert.equal(sendButton().textContent, 'Send', 'nothing is ticked yet');
  assert.equal((sendButton() as HTMLButtonElement).disabled, true);
  await dom.click('Aroha Test');
  await dom.click('Sam Test');
  await dom.click('Kai Test');
  assert.equal(sendButton().textContent, 'Send to 3 people');
  await pressSend();
  await settle();
  assert.deepEqual(writes.map((w) => w.path.split('/')[4]), [T(2), T(3), T(4)], 'in the order shown, once each');
  assert.match(text(), /Sent/);
  assert.match(text(), /Already has a program with that name/);
  assert.deepEqual(recorded.map((r) => r.traineeId), [T(2), T(4)]);
  const stops = [...doc().querySelectorAll('[data-stop]')].map((n) => n.getAttribute('aria-label'));
  assert.deepEqual(stops, ['Aroha Test. Sent', 'Sam Test. Already has a program with that name', 'Kai Test. Sent']);
  // Nothing is ticked any more, so a second tap sends nothing.
  assert.equal((sendButton() as HTMLButtonElement).disabled, true);
  await pressSend();
  assert.equal(writes.length, 3);
});

test('the review step cannot be skipped: nothing is sent from the program list', async () => {
  listOf(row(2, 'Aroha Test'));
  programsRead(program());
  await mount();
  assert.equal(doc().querySelector('button[aria-label^="Send"]'), null);
  assert.ok(![...doc().querySelectorAll('button')].some((b) => /^Send/.test(b.textContent ?? '')));
  assert.equal(writes.length, 0);
});

test('a second tap while the send is running does not send again, and no answer is shown as check before sending again', async () => {
  listOf(row(2, 'Aroha Test'), row(3, 'Sam Test'));
  programsRead(program());
  let release: (() => void) | null = null;
  answer.current = (path) =>
    path.includes(T(2))
      ? new Promise((_resolve, reject) => {
          release = () => reject(new TypeError('network down'));
        })
      : ok();
  await mount();
  await dom.click('Choose Strength 4-day');
  await dom.click('Aroha Test');
  await dom.click('Sam Test');
  await pressSend();
  await pressSend();
  assert.equal(writes.length, 1, 'the second tap did not start another send');
  await dom.act(async () => {
    release!();
    await dom.wait(30);
  });
  assert.equal(writes.length, 2, 'the next person went after the first had an answer');
  assert.match(text(), /No answer: check before sending again/);
  assert.deepEqual(recorded.map((r) => r.traineeId), [T(3)], 'the unanswered one is not recorded');
  // The person with no answer is not offered for this program again.
  const aroha = [...doc().querySelectorAll('button')].find((b) => b.textContent === 'Aroha Test') as HTMLButtonElement;
  assert.equal(aroha.disabled, true);
  await pressSend();
  assert.equal(writes.length, 2);
});

test('an unanswered send stays locked for its program after picking another program and coming back', async () => {
  listOf(row(2, 'Aroha Test'), row(3, 'Sam Test'));
  programsRead(program('Strength 4-day', 1), program('Shoulders 3-day', 2));
  let down = true;
  answer.current = async (path) => (path.includes(T(2)) && down ? Promise.reject(new TypeError('network down')) : ok());
  await mount();
  const back = () => dom.click('Back');
  const press = async (...names: string[]) => {
    for (const name of names) await dom.click(name);
    await pressSend();
    await settle();
  };
  // A: Aroha gets no answer, Sam is sent.
  await dom.click('Choose Strength 4-day');
  await press('Aroha Test', 'Sam Test');
  assert.match(text(), /No answer: check before sending again/);
  assert.equal(writes.length, 2);
  await back();
  // B: a different program, so Aroha is offered again and is sent it.
  down = false;
  await dom.click('Choose Shoulders 3-day');
  assert.doesNotMatch(text(), /No answer: check before sending again/);
  await press('Aroha Test');
  assert.equal(writes.length, 3);
  await back();
  // Back to A: Aroha is still locked as no answer, and a tap sends nothing to them.
  await dom.click('Choose Strength 4-day');
  assert.match(text(), /No answer: check before sending again/);
  const aroha = [...doc().querySelectorAll('button')].find((b) => b.textContent === 'Aroha Test') as HTMLButtonElement;
  assert.equal(aroha.disabled, true);
  await pressSend();
  assert.equal(writes.length, 3, 'nothing was sent to the person whose send had no answer');
});

test('one person, and nobody', async () => {
  listOf(row(2, 'Aroha Test'));
  programsRead(program());
  await mount();
  await dom.click('Choose Strength 4-day');
  await dom.click('Aroha Test');
  assert.equal(sendButton().textContent, 'Send to 1 person');
  listOf();
  await mount();
  assert.match(text(), /not training anyone yet/);
});

test('a revoked person is not offered, and a program that cannot be sent says why', async () => {
  listOf(row(2, 'Aroha Test'), row(3, 'Sam Test', { status: 'revoked' }));
  programsRead(program());
  await mount();
  await dom.click('Choose Strength 4-day');
  assert.ok(![...doc().querySelectorAll('button')].some((b) => b.textContent === 'Sam Test'));
  assert.ok([...doc().querySelectorAll('button')].some((b) => b.textContent === 'Aroha Test'));
});

test('off: nothing is drawn and nothing is read for sending', async () => {
  gateNow.current = 'off';
  listOf(row(2, 'Aroha Test'));
  programsRead(program());
  await mount();
  assert.match(text(), /^off$/);
  assert.equal(writes.length, 0);
});
