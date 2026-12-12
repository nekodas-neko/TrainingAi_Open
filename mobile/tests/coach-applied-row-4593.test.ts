import test from 'node:test';
import assert from 'node:assert/strict';
import { createUIMessageStreamResponse, type UIMessage, type UIMessageChunk } from 'ai';
import { WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { CoachConversation } from '../src/features/coach/data/CoachConversation.ts';
import { appliedLine, undoneLine } from '../src/features/coach/data/changeOutcome.ts';
import { soleToolOfLastStep } from '../src/features/coach/data/auto-send.ts';
import { WidgetResultSchema } from '../src/features/coach/data/widgets.ts';
import type { AccountConnection } from '../src/features/account/session.ts';

// #4593: after Apply on a change card the row can be undone where it stands, and "Done" is written
// from the change record, not by a second model request. No network, no model: every request the
// phone would make to the Coach is counted here.
const id = (n: number) => `93000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SUMMARY = 'Made-up Press: one plate lighter next time';
const card = {
  type: 'tool-input-available' as const,
  toolName: 'proposeChange',
  toolCallId: 'card1',
  input: { kind: 'change_preview', title: 'Lighter next workout' },
};
const stream = (chunks: UIMessageChunk[]) =>
  createUIMessageStreamResponse({
    stream: new ReadableStream({
      start(c) {
        chunks.forEach((x) => c.enqueue(x));
        c.close();
      },
    }),
  });
const cardTurn = (extra: UIMessageChunk[] = []) =>
  stream([
    { type: 'start', messageId: id(60) },
    { type: 'start-step' },
    ...extra,
    card,
    { type: 'finish-step' },
    { type: 'finish', finishReason: 'tool-calls' },
  ]);
const words = (text: string) =>
  stream([
    { type: 'start', messageId: id(61) },
    { type: 'text-start', id: 't' },
    { type: 'text-delta', id: 't', delta: text },
    { type: 'text-end', id: 't' },
    { type: 'finish', finishReason: 'stop' },
  ]);

function world(first: () => Response) {
  const values = new Map<string, string>();
  const requests: { messages: UIMessage[] }[] = [];
  const connection: AccountConnection = {
    origin: 'https://example.com',
    userId: id(1),
    timezone: 'Australia/Brisbane',
    get: async () => ({ threads: [], changes: [] }),
    coachStream: async (body) => {
      requests.push(body as { messages: UIMessage[] });
      return requests.length === 1 ? first() : words('Noted.');
    },
    post: async (path) =>
      path === '/api/coach/threads' ? { threadId: id(50) } : { changeId: id(90), summary: SUMMARY },
  };
  const resources = new WorkoutResources(
    {
      get: async (k) => values.get(k) ?? null,
      set: async (k, v) => void values.set(k, v),
      remove: async (k) => void values.delete(k),
    },
    connection,
  );
  let next = 1000;
  return { requests, chat: new CoachConversation(resources, 'general', () => id(++next)) };
}
const settle = async (chat: CoachConversation) => {
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setImmediate(r));
    if (!chat.busy) break;
  }
};
const lastParts = (chat: CoachConversation) =>
  chat.chat.messages.at(-1)!.parts as { type: string; text?: string; output?: Record<string, unknown> }[];
const applied = { status: 'applied' as const, summary: SUMMARY, changeId: id(90) };

test('applying a lone change card sends no second request and writes the Done line itself', async () => {
  const w = world(() => cardTurn());
  await w.chat.initialize();
  await w.chat.send('Too heavy');
  assert.equal(w.requests.length, 1, 'the card turn');
  w.chat.resolve('card1', applied);
  await settle(w.chat);
  assert.equal(w.requests.length, 1, 'Apply asked the model nothing (it was 2 before #4593)');
  const parts = lastParts(w.chat);
  assert.equal(parts.at(-1)!.type, 'text');
  assert.equal(parts.at(-1)!.text, `Done — ${SUMMARY}.`);
  assert.equal(w.chat.chat.messages.length, 2, 'the line joins the Coach message, no new message');
  w.chat.dispose();
});

test('the next turn still knows the change was applied, and which record it made', async () => {
  const w = world(() => cardTurn());
  await w.chat.initialize();
  await w.chat.send('Too heavy');
  w.chat.resolve('card1', applied);
  await settle(w.chat);
  await w.chat.send('And the bench?');
  assert.equal(w.requests.length, 2);
  const sent = w.requests[1].messages.find((m) => m.role === 'assistant')!.parts as typeof lastParts extends (c: never) => infer R ? R : never;
  const tool = sent.find((p) => p.type === 'tool-proposeChange')!;
  assert.deepEqual(tool.output, applied);
  assert.equal(sent.at(-1)!.text, `Done — ${SUMMARY}.`);
  w.chat.dispose();
});

test('a card beside another tool call of its step still goes back to the model', async () => {
  const chart: UIMessageChunk[] = [
    { type: 'tool-input-available', toolName: 'renderChart', toolCallId: 'chart1', input: { kind: 'chart' } },
    { type: 'tool-output-error', toolCallId: 'chart1', errorText: 'An error occurred.' },
  ];
  const w = world(() => cardTurn(chart));
  await w.chat.initialize();
  await w.chat.send('Chart it and lower it');
  w.chat.resolve('card1', applied);
  await settle(w.chat);
  assert.equal(w.requests.length, 2);
  assert.ok(!lastParts(w.chat).some((p) => p.text?.startsWith('Done')), 'no local line when the model answers');
  w.chat.dispose();
});

test('a result with no change record (confirmed by checking) keeps the model reply', async () => {
  const w = world(() => cardTurn());
  await w.chat.initialize();
  await w.chat.send('Too heavy');
  w.chat.resolve('card1', { status: 'applied', summary: 'Change applied.' });
  await settle(w.chat);
  assert.equal(w.requests.length, 2);
  w.chat.dispose();
});

test('undoing from the row marks it, tells the conversation, and sends nothing', async () => {
  const w = world(() => cardTurn());
  await w.chat.initialize();
  await w.chat.send('Too heavy');
  w.chat.resolve('card1', applied);
  await settle(w.chat);
  w.chat.undone('card1');
  await settle(w.chat);
  assert.equal(w.requests.length, 1);
  const parts = lastParts(w.chat);
  assert.equal(parts.find((p) => p.type === 'tool-proposeChange')!.output!.undone, true);
  assert.equal(parts.at(-1)!.text, `Undone — ${SUMMARY}.`);
  const before = JSON.stringify(w.chat.chat.messages);
  w.chat.undone('card1');
  assert.equal(JSON.stringify(w.chat.chat.messages), before, 'a second call changes nothing');
  w.chat.dispose();
});

test('the lines and the result shape', () => {
  assert.equal(appliedLine('Press: heavier next time.'), 'Done — Press: heavier next time.');
  assert.equal(undoneLine('Press: heavier next time'), 'Undone — Press: heavier next time.');
  assert.ok(WidgetResultSchema.safeParse({ status: 'applied', summary: 's' }).success, 'an older result still reads');
  assert.ok(WidgetResultSchema.safeParse({ ...applied, undone: true }).success);
  assert.ok(!WidgetResultSchema.safeParse({ ...applied, changeId: 'not-an-id' }).success);
  const message = (parts: unknown[]) => ({ id: 'm', role: 'assistant', parts }) as UIMessage;
  const tool = (toolCallId: string) => ({ type: 'tool-proposeChange', toolCallId });
  assert.equal(soleToolOfLastStep(message([{ type: 'step-start' }, tool('a')]), 'a'), true);
  assert.equal(soleToolOfLastStep(message([tool('a'), { type: 'step-start' }, tool('b')]), 'b'), true);
  assert.equal(soleToolOfLastStep(message([{ type: 'step-start' }, tool('a'), tool('b')]), 'a'), false);
  assert.equal(soleToolOfLastStep(undefined, 'a'), false);
});

// #4596: the card for a change the server refuses as moving nothing offers OK and no Apply.
import { offersNoApply } from '../src/features/coach/data/changeOutcome.ts';
test('a previewed refusal leaves the card with no Apply; a normal preview and no preview keep it', () => {
  assert.equal(offersNoApply({ refusal: 'Nothing changes: Made-up Press stays at 3 × 8.' }), true);
  assert.equal(offersNoApply({}), false);
  assert.equal(offersNoApply(null), false);
});
