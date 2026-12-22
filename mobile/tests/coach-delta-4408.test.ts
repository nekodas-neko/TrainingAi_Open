import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createUIMessageStreamResponse, type UIMessage, type UIMessageChunk } from 'ai';
import { ApiError } from '../src/features/account/api/client.ts';
import { WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { CoachConversation } from '../src/features/coach/data/CoachConversation.ts';
import { applyDelta, THREAD_FULL, type CoachDelta } from '@trainingai/shared/coach/delta';
import type { AccountConnection } from '../src/features/account/session.ts';

// #4408. A stand-in server that keeps one thread and speaks either the current protocol (full history
// every turn, no revision) or the new one (deltas against a revision). No network, no model.
const id = (n: number) => `40000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
type Row = { role: string; parts: unknown[] };
const reply = (text: string) => {
  const chunks: UIMessageChunk[] = [
    { type: 'start', messageId: id(900) },
    { type: 'text-start', id: 't' },
    { type: 'text-delta', id: 't', delta: text },
    { type: 'text-end', id: 't' },
    { type: 'finish', finishReason: 'stop' },
  ];
  return createUIMessageStreamResponse({
    stream: new ReadableStream({
      start(c) {
        chunks.forEach((x) => c.enqueue(x));
        c.close();
      },
    }),
  });
};
const refusal = () => new ApiError(409, undefined, undefined, '/api/coach', true, 'coach_thread_mismatch');
const invalid = (path: string) => new ApiError(400, undefined, undefined, path, true, 'Invalid request body');

function world(mode: 'new' | 'old', saveMs = 0) {
  const values = new Map<string, string>();
  const server = { rows: [] as Row[], revision: 0, threadId: id(77) };
  const turns: { shape: 'full' | 'delta'; bytes: number; model: Row[]; delta?: CoachDelta }[] = [];
  const saves: { shape: 'full' | 'delta'; bytes: number }[] = [];
  const stats = { refusals: 0 };
  let moveOn = false; // another device saved: the server's revision moves under the phone
  const check = (d: CoachDelta) =>
    d.threadId === server.threadId && d.base.count === server.rows.length && d.base.revision === `r${server.revision}`;
  const connection: AccountConnection = {
    origin: 'https://example.com',
    userId: id(1),
    timezone: 'Australia/Brisbane',
    get: async (path: string) =>
      path === '/api/coach/threads'
        ? { messages: server.rows, ...(mode === 'new' && { revision: `r${server.revision}` }) }
        : { threads: [], changes: [] },
    coachStream: async (body) => {
      const b = body as { messages?: Row[]; turn?: CoachDelta };
      const bytes = Buffer.byteLength(JSON.stringify(body));
      if (b.turn) {
        if (mode === 'old') throw invalid('/api/coach');
        if (moveOn || !check(b.turn)) {
          stats.refusals++;
          throw refusal();
        }
        turns.push({ shape: 'delta', bytes, delta: b.turn, model: applyDelta(server.rows, b.turn) as Row[] });
      } else {
        turns.push({ shape: 'full', bytes, model: b.messages! });
      }
      return reply('Steady across the block.');
    },
    post: async (path: string, body: unknown) => {
      if (saveMs) await new Promise((r) => setTimeout(r, saveMs)); // a save that takes real time
      const bytes = Buffer.byteLength(JSON.stringify(body));
      const b = body as { messages?: Row[]; threadId?: string | null } & Partial<CoachDelta>;
      if (b.base) {
        if (mode === 'old') throw invalid(path);
        if (!check(b as CoachDelta)) throw refusal();
        server.rows = applyDelta(server.rows, b as CoachDelta) as Row[];
        saves.push({ shape: 'delta', bytes });
      } else {
        server.rows = b.messages!;
        saves.push({ shape: 'full', bytes });
      }
      server.revision++;
      return { threadId: server.threadId, ...(mode === 'new' && { revision: `r${server.revision}` }) };
    },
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
  return {
    server, turns, saves, stats, values, resources,
    moveOn: (on = true) => (moveOn = on),
    chat: () => new CoachConversation(resources, 'general', () => id(++next)),
  };
}
/** A tool result of a realistic size: several KB of made-up rows. */
const rows = (n: number) =>
  Array.from({ length: 48 }, (_, i) => ({ date: `2026-01-${String(1 + (i % 27)).padStart(2, '0')}`, topSetKg: 40 + ((i + n) % 30), note: 'Made-up row, bar speed steady.'.repeat(4) }));
const conversation = (turns: number): UIMessage[] =>
  Array.from({ length: turns }, (_, n) => [
    { id: `u${n}`, role: 'user', parts: [{ type: 'text', text: `Question ${n}` }] },
    {
      id: `a${n}`,
      role: 'assistant',
      parts: [
        { type: 'tool-getWorkoutsByExercise', toolCallId: `c${n}`, state: 'output-available', input: {}, output: rows(n) },
        { type: 'text', text: `Answer ${n}` },
      ],
    },
  ]).flat() as UIMessage[];
const plain = (m: Row) => ({ role: m.role, parts: m.parts });

async function warm(w: ReturnType<typeof world>, turns: number) {
  const chat = w.chat();
  await chat.initialize();
  chat.chat.messages = conversation(turns);
  await chat.saveHistory(true); // the thread is on the server, as after 20 turns
  return chat;
}

test('a long conversation sends a turn and a save of a few kilobytes, not the whole thread', async () => {
  const w = world('new'),
    chat = await warm(w, 20);
  const fullBytes = Buffer.byteLength(JSON.stringify({ messages: chat.chat.messages }));
  w.turns.length = 0;
  w.saves.length = 0;
  await chat.send('And my overall volume this block?');
  await chat.saveHistory();
  assert.equal(w.turns[0].shape, 'delta');
  assert.equal(w.saves[0].shape, 'delta');
  console.info(`[4408 phone] turn ${w.turns[0].bytes} B and save ${w.saves[0].bytes} B, against ${fullBytes} B in full`);
  assert.ok(w.turns[0].bytes < 2500 && w.saves[0].bytes < 2500);
  assert.ok(fullBytes > 100_000);
  // The server rebuilt exactly what the phone holds, and its copy now matches the phone's.
  assert.deepEqual(w.turns[0].model, chat.chat.messages.slice(0, -1).map(plain));
  assert.deepEqual(w.server.rows, chat.chat.messages.map(plain));
  chat.dispose();
});
test('the request does not grow with the turn count', async () => {
  const w = world('new'),
    chat = await warm(w, 2);
  const sizes: number[] = [];
  for (let n = 0; n < 6; n++) {
    await chat.send(`Another question ${n}`);
    await chat.saveHistory();
    sizes.push(w.turns.at(-1)!.bytes);
  }
  assert.ok(w.turns.slice(-6).every((t) => t.shape === 'delta'));
  assert.ok(Math.max(...sizes) - Math.min(...sizes) < 200, `sizes ${sizes}`);
});
test('a card answered since the last save travels as a changed message, and the server sees the answer', async () => {
  const w = world('new'),
    chat = await warm(w, 4);
  const last = chat.chat.messages.length - 1;
  chat.chat.messages = chat.chat.messages.map((m, i) =>
    i === last
      ? ({ ...m, parts: [...m.parts, { type: 'tool-proposeChange', toolCallId: 'x', state: 'output-available', input: {}, output: { status: 'applied', summary: 'Done.' } }] } as UIMessage)
      : m,
  );
  await chat.send('Thanks');
  assert.deepEqual(w.turns.at(-1)!.delta!.changed.map((c) => c.index), [last]);
  assert.deepEqual(w.turns.at(-1)!.model.slice(0, last + 1), chat.chat.messages.slice(0, last + 1).map(plain));
  chat.dispose();
});
test('a Retry cut sends the shorter conversation, and the save drops the cut rows', async () => {
  const w = world('new'),
    chat = await warm(w, 4);
  chat.chat.messages = chat.chat.messages.slice(0, -1);
  chat.chat.messages = [...chat.chat.messages, { id: 'q', role: 'user', parts: [{ type: 'text', text: 'Again' }] } as UIMessage].slice(0, 8);
  await chat.send('Once more');
  assert.equal(w.turns.at(-1)!.shape, 'delta');
  assert.deepEqual(w.turns.at(-1)!.model, chat.chat.messages.slice(0, -1).map(plain));
  await chat.saveHistory();
  assert.deepEqual(w.server.rows, chat.chat.messages.map(plain));
  chat.dispose();
});
test('a server whose copy moved on refuses once, and the phone sends the full history once and carries on', async () => {
  const w = world('new'),
    chat = await warm(w, 3);
  w.moveOn();
  w.turns.length = 0;
  await chat.send('Question after the other device saved');
  assert.equal(w.stats.refusals, 1);
  w.moveOn(false); // the other device is done
  assert.equal(w.turns.length, 1);
  assert.equal(w.turns[0].shape, 'full');
  assert.deepEqual(w.turns[0].model.map(plain), chat.chat.messages.slice(0, -1).map(plain));
  assert.equal(chat.getSnapshot().stopped, false);
  await chat.saveHistory();
  // The save after the refusal is full too (the phone no longer knows the server's copy), and it
  // learns the new revision: the turn after that is a delta again.
  assert.equal(w.saves.at(-1)!.shape, 'full');
  await chat.send('Next');
  assert.equal(w.turns.at(-1)!.shape, 'delta');
  chat.dispose();
});
test('against a server that sends no revision, every turn and save is the full history, as today', async () => {
  const w = world('old'),
    chat = await warm(w, 3);
  await chat.send('Question');
  await chat.saveHistory();
  await chat.send('Another');
  assert.ok(w.turns.every((t) => t.shape === 'full'));
  assert.ok(w.saves.every((s) => s.shape === 'full'));
  assert.equal(chat.getSnapshot().historyError, null);
  chat.dispose();
});
test('a revision kept from a server that is later replaced by an older one costs one full resend', async () => {
  const w = world('new'),
    chat = await warm(w, 3);
  await chat.checkpoint();
  chat.dispose();
  const old = world('old');
  old.values.set([...w.values.keys()][0], [...w.values.values()][0]);
  for (const [k, v] of w.values) old.values.set(k, v);
  old.server.rows = w.server.rows;
  const again = old.chat();
  await again.initialize();
  await again.send('After the server changed');
  assert.equal(old.turns.length, 1);
  assert.equal(old.turns[0].shape, 'full');
  assert.equal(again.getSnapshot().stopped, false);
  again.dispose();
});
test('a conversation reopened after a restart cuts its first turn against the saved revision', async () => {
  const w = world('new'),
    chat = await warm(w, 3);
  await chat.checkpoint();
  chat.dispose();
  const again = w.chat();
  await again.initialize();
  await again.send('After a restart');
  assert.equal(w.turns.at(-1)!.shape, 'delta');
  again.dispose();
});
test('a conversation with unsaved messages after a restart sends the full history', async () => {
  const w = world('new'),
    chat = await warm(w, 3);
  chat.chat.messages = [...chat.chat.messages, { id: 'z', role: 'user', parts: [{ type: 'text', text: 'Never saved' }] } as UIMessage];
  await chat.checkpoint();
  chat.dispose();
  const again = w.chat();
  await again.initialize();
  await again.send('After a restart');
  assert.equal(w.turns.at(-1)!.shape, 'full');
  again.dispose();
});
test('a conversation opened from History is continued with a delta against what was opened', async () => {
  const w = world('new');
  w.server.rows = conversation(3).map(plain);
  const chat = w.chat();
  await chat.initialize();
  assert.equal(await chat.open(w.server.threadId), true);
  await chat.send('Continuing');
  assert.equal(w.turns.at(-1)!.shape, 'delta');
  assert.deepEqual(w.turns.at(-1)!.model, chat.chat.messages.slice(0, -1).map(plain));
  chat.dispose();
});

// #4408 review, item 1: the turn after an Apply. The Apply answers a card, which starts both a save and
// a continuation; the continuation must wait for the save and then go as a delta.
const withCard = async (w: ReturnType<typeof world>) => {
  const chat = await warm(w, 20);
  chat.chat.messages = [
    ...chat.chat.messages,
    {
      id: 'card',
      role: 'assistant',
      parts: [{ type: 'tool-proposeChange', toolCallId: 'card-1', state: 'input-available', input: { note: 'Made-up change' } }],
    } as UIMessage,
  ];
  await chat.saveHistory(true);
  return chat;
};
const settle = async (chat: CoachConversation) => {
  for (let i = 0; i < 100 && (chat.busy || i < 5); i++) await new Promise((r) => setTimeout(r, 5));
  await chat.saveHistory();
};
test('the turn after an Apply is a delta: no messages in the body, and the outcome reaches the server', async () => {
  const w = world('new', 40),
    chat = await withCard(w);
  w.turns.length = 0;
  w.saves.length = 0;
  chat.resolve('card-1', { status: 'applied', summary: 'Done.' } as never);
  await settle(chat);
  assert.equal(w.turns.length, 1);
  assert.equal(w.turns[0].shape, 'delta');
  assert.ok(w.turns[0].bytes < 3000, `body ${w.turns[0].bytes} B`);
  console.info(`[4408 phone] turn after an Apply: ${w.turns[0].bytes} B`);
  assert.deepEqual(
    w.server.rows.map((m) => JSON.stringify(m.parts)).join(),
    chat.chat.messages.map((m) => JSON.stringify(m.parts)).join(),
  );
  assert.ok(JSON.stringify(w.server.rows).includes('"applied"'));
  chat.dispose();
});
test('an Apply whose continuation fails still saves the outcome', async () => {
  const w = world('new', 40),
    chat = await withCard(w);
  const connection = w.resources.connection as { coachStream: (b: unknown) => Promise<Response> };
  connection.coachStream = async () => {
    throw new Error('network request failed');
  };
  chat.resolve('card-1', { status: 'applied', summary: 'Done.' } as never);
  await settle(chat);
  assert.ok(JSON.stringify(w.server.rows).includes('"applied"'));
  chat.dispose();
});
test('an Apply on an older card starts no continuation and still saves the outcome', async () => {
  const w = world('new', 40),
    chat = await withCard(w);
  chat.chat.messages = [
    ...chat.chat.messages,
    { id: 'later', role: 'user', parts: [{ type: 'text', text: 'Never mind' }] } as UIMessage,
    { id: 'later-a', role: 'assistant', parts: [{ type: 'text', text: 'Ok.' }] } as UIMessage,
  ];
  w.turns.length = 0;
  chat.resolve('card-1', { status: 'applied', summary: 'Done.' } as never);
  await settle(chat);
  assert.ok(JSON.stringify(w.server.rows).includes('"applied"'));
  chat.dispose();
});
test('a message typed while a save is in flight goes as a delta once the save lands', async () => {
  const w = world('new', 40),
    chat = await warm(w, 6);
  chat.chat.messages = [...chat.chat.messages.slice(0, -1), { ...chat.chat.messages.at(-1)!, parts: [{ type: 'text', text: 'Edited' }] } as UIMessage];
  const saving = chat.saveHistory();
  w.turns.length = 0;
  await chat.send('While saving');
  await saving;
  assert.equal(w.turns[0].shape, 'delta');
  chat.dispose();
});
test('an Apply while a reply is streaming starts no continuation and no save of its own', async () => {
  const w = world('new', 10),
    chat = await withCard(w);
  const connection = w.resources.connection as { coachStream: (b: unknown, s?: AbortSignal) => Promise<Response> };
  let release: () => void = () => {};
  const open = new Promise<void>((r) => (release = r));
  connection.coachStream = async () => {
    await open;
    return reply('Late.');
  };
  w.saves.length = 0;
  const sending = chat.send('Another question');
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(chat.busy, true);
  chat.resolve('card-1', { status: 'applied', summary: 'Done.' } as never);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(w.saves.length, 0);
  release();
  await sending;
  chat.dispose();
});

// #4991: a thread at the server's size ceiling.
test('a full thread says so, stays on screen, and a new chat saves', async () => {
  const w = world('new'),
    chat = await warm(w, 2);
  const post = w.resources.connection.post;
  let full = true;
  w.resources.connection.post = async (path, body) => {
    if (full) throw new ApiError(413, undefined, undefined, path, false, THREAD_FULL);
    return post.call(w.resources.connection, path, body);
  };
  chat.chat.messages = conversation(3);
  await chat.saveHistory();
  assert.equal(chat.getSnapshot().historyError, THREAD_FULL);
  assert.equal(chat.chat.messages.length, 6);
  full = false;
  assert.equal(await chat.newConversation(), true);
  assert.equal(chat.chat.messages.length, 0);
  assert.equal(chat.getSnapshot().localThreads.length, 1); // the refused conversation is kept on the phone
  chat.chat.messages = conversation(1);
  await chat.saveHistory();
  assert.equal(w.saves.at(-1)!.shape, 'full');
  assert.equal(w.server.rows.length, 2);
  chat.dispose();
});
