import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { convertToModelMessages, type UIMessage } from 'ai';
import { messageSchema, repairLocalLines } from '../src/features/coach/data/models.ts';
import { CoachConversation } from '../src/features/coach/data/CoachConversation.ts';
import { WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import {
  MOVED_ON_TEXT,
  WRITE_BUSY_TEXT,
  singleFlight,
  undoFromRow,
  undoneInHistory,
} from '../src/features/coach/data/appliedUndo.ts';
import type { AccountConnection } from '../src/features/account/session.ts';

const id = (n: number) => `94000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SUMMARY = 'Made-up Press: one plate lighter next time';
const applied = { status: 'applied' as const, summary: SUMMARY, changeId: id(90) };

function conversation() {
  const values = new Map<string, string>();
  const connection: AccountConnection = {
    origin: 'https://example.com',
    userId: id(1),
    timezone: 'Australia/Brisbane',
    get: async () => ({ threads: [], changes: [] }),
    coachStream: async () => {
      throw new Error('no request expected');
    },
    post: async () => ({ threadId: id(50) }),
  };
  const resources = new WorkoutResources(
    {
      get: async (k) => values.get(k) ?? null,
      set: async (k, v) => void values.set(k, v),
      remove: async (k) => void values.delete(k),
    },
    connection,
  );
  let n = 1000;
  return new CoachConversation(resources, 'general', () => id(++n));
}
// The card turn as the AI SDK stores it: step-start, then the tool part waiting for its answer.
const cardMessage = (): UIMessage =>
  ({
    id: id(60),
    role: 'assistant',
    parts: [
      { type: 'step-start' },
      {
        type: 'tool-proposeChange',
        toolCallId: 'card1',
        state: 'input-available',
        input: { kind: 'change_preview', title: 'Lighter next workout' },
      },
    ],
  }) as UIMessage;
const shape = async (messages: UIMessage[]) =>
  (await convertToModelMessages(messages, { ignoreIncompleteToolCalls: true })).map((m) => ({
    role: m.role,
    parts: (m.content as { type: string }[]).map((p) => p.type),
  }));

test('after Apply the stored line converts to call → response → text, as a real reply does', async () => {
  const chat = conversation();
  await chat.initialize();
  chat.chat.messages = [{ id: id(59), role: 'user', parts: [{ type: 'text', text: 'Too heavy' }] }, cardMessage()] as UIMessage[];
  chat.resolve('card1', applied);
  assert.deepEqual(await shape(chat.chat.messages), [
    { role: 'user', parts: ['text'] },
    { role: 'assistant', parts: ['tool-call'] },
    { role: 'tool', parts: ['tool-result'] },
    { role: 'assistant', parts: ['text'] },
  ]);
  chat.dispose();
});

test('after Undo the two lines are one text step: still call → response → text', async () => {
  const chat = conversation();
  await chat.initialize();
  chat.chat.messages = [cardMessage()];
  chat.resolve('card1', applied);
  chat.undone('card1');
  assert.deepEqual(await shape(chat.chat.messages), [
    { role: 'assistant', parts: ['tool-call'] },
    { role: 'tool', parts: ['tool-result'] },
    { role: 'assistant', parts: ['text', 'text'] },
  ]);
  chat.dispose();
});

test('a conversation saved without the step marker is repaired on load', async () => {
  const old = {
    id: 'm',
    role: 'assistant' as const,
    parts: [
      { type: 'step-start' },
      { type: 'tool-proposeChange', toolCallId: 'card1', state: 'output-available', input: {}, output: applied },
      { type: 'text', text: `Done — ${SUMMARY}.` },
    ],
  };
  const loaded = messageSchema.parse(old);
  assert.deepEqual(
    loaded.parts.map((p) => p.type),
    ['step-start', 'tool-proposeChange', 'step-start', 'text'],
  );
  assert.deepEqual((await shape([loaded])).map((m) => m.role), ['assistant', 'tool', 'assistant']);
  // Nothing else is touched: a model reply (marker present) and a user message pass through unchanged.
  assert.equal(repairLocalLines(loaded), loaded);
  const user = { id: 'u', role: 'user' as const, parts: [{ type: 'text' }] };
  assert.equal(repairLocalLines(user), user);
});

test('the row sends nothing when a write is in flight, and says so', async () => {
  assert.deepEqual(await undoFromRow({ undo: async () => false }, id(90)), { kind: 'busy', text: WRITE_BUSY_TEXT });
  assert.deepEqual(await undoFromRow({ undo: async () => true }, id(90)), { kind: 'done' });
});

test('409 moved on closes the row; a busy 409 and an offline failure stay retryable', async () => {
  const fail = (error: unknown) => undoFromRow({ undo: async () => Promise.reject(error) }, id(90));
  assert.deepEqual(await fail({ status: 409 }), { kind: 'moved', text: MOVED_ON_TEXT });
  const busy = await fail({ status: 409, busy: true });
  assert.equal(busy.kind, 'failed');
  const offline = await fail(new TypeError('Network request failed'));
  assert.equal(offline.kind, 'failed');
  assert.ok((offline as { text: string }).text.length > 0);
});

test('a double tap sends one request', async () => {
  const once = singleFlight();
  let calls = 0,
    release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const press = () => once(async () => (calls++, await gate, 'ok'));
  const first = press();
  assert.equal(await press(), undefined, 'the second tap while the first is out does nothing');
  release();
  assert.equal(await first, 'ok');
  assert.equal(calls, 1);
  assert.equal(await once(async () => 'again'), 'again', 'free again afterwards');
});

test('undone in History → Changes is read from the change record', () => {
  const history = { changes: [{ id: id(90), undoneAt: '2026-12-12T01:00:00Z' }, { id: id(91), undoneAt: null }] };
  assert.equal(undoneInHistory(history, id(90)), true);
  assert.equal(undoneInHistory(history, id(91)), false);
  assert.equal(undoneInHistory(history, undefined), false);
  assert.equal(undoneInHistory(null, id(90)), false);
});

// The components are not rendered in this suite (node, no native renderer): these pin the wiring.
const source = (path: string) => readFileSync(new URL(`../src/features/coach/components/${path}`, import.meta.url), 'utf8');
test('the applied row calls the same undo as History and the OK-only card is wired', () => {
  const row = source('CoachMessage.tsx');
  assert.match(row, /undoFromRow\(coach\.actions, changeId\)/, 'Undo goes through actions.undo, as History does');
  assert.match(row, /verdict\.kind === 'done'\) onUndone\(\)/);
  assert.match(row, /undoneInHistory\(history\.data, changeId\)/);
  assert.match(row, /Already undone/);
  assert.match(row, /!undone && !already && !gone && changeId/);
  const card = source('CoachChanges.tsx');
  assert.match(card, /onResult && offersNoApply\(preview\)[\s\S]{0,300}title="OK"/);
  assert.match(card, /onResult && !offersNoApply\(preview\)/, 'Apply is only in the other branch');
  assert.match(source('CoachHistory.tsx'), /undoFromRow\(coach\.actions, id\)/, 'History reads the answer as the row does (#5123)');
});
