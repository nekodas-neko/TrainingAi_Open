import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { UIMessage } from 'ai';
import { coachStore, id, PREFIX } from './fixtures/coach-store.ts';

// #4407 item 2: the text being typed is the box's own; the conversation hears it without a redraw.
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const sentText = (request: Record<string, unknown>) =>
  (request.messages as UIMessage[])
    .filter((m) => m.role === 'user')
    .map((m) => (m.parts[0] as { text: string }).text);

test('typing tells no subscriber and changes no revision, but the conversation has the text', async () => {
  const f = coachStore(),
    chat = f.open();
  await chat.initialize();
  let heard = 0;
  chat.subscribe(() => heard++);
  const revision = chat.getSnapshot().inputRevision;
  for (const typed of ['h', 'he', 'hel', 'hell', 'hello']) chat.input(typed);
  assert.equal(heard, 0);
  assert.equal(chat.getSnapshot().inputRevision, revision);
  assert.equal(chat.getSnapshot().input, 'hello');
  chat.dispose();
});

test('a message sent inside the pause sends what is in the box', async () => {
  const f = coachStore(),
    chat = f.open();
  await chat.initialize();
  chat.input('Swap my squat for something gentler');
  assert.equal(f.writes.length, 0, 'nothing has been saved yet');
  await chat.send();
  assert.deepEqual(sentText(f.requests[0]), ['Swap my squat for something gentler']);
  chat.input('Second thought');
  await chat.send('Second thought');
  assert.deepEqual(sentText(f.requests[1]).at(-1), 'Second thought');
  chat.dispose();
});

test('sending clears the box: the revision moves and the text is empty', async () => {
  const f = coachStore(),
    chat = f.open();
  await chat.initialize();
  chat.input('Hello there');
  const revision = chat.getSnapshot().inputRevision;
  await chat.send('Hello there');
  assert.equal(chat.getSnapshot().input, '');
  assert.ok(chat.getSnapshot().inputRevision > revision);
  chat.dispose();
});

test('a suggestion chip sends its own message and clears what was typed', async () => {
  const f = coachStore(),
    chat = f.open();
  await chat.initialize();
  chat.input('half a thought');
  await chat.send('How is my week looking?');
  assert.deepEqual(sentText(f.requests[0]), ['How is my week looking?']);
  assert.equal(chat.getSnapshot().input, '');
  chat.dispose();
});

test('open cards are still recorded before a typed message, and sent with it', async () => {
  const f = coachStore(),
    chat = f.open();
  await chat.initialize();
  chat.chat.messages = [
    {
      id: id(300),
      role: 'assistant',
      parts: [
        { type: 'tool-renderChangePreview', toolCallId: 'card-1', state: 'input-available', input: {} },
      ],
    },
  ] as unknown as UIMessage[];
  chat.noteOpen('card-1', { status: 'stale', detail: 'Not applied.' } as never);
  chat.input('Never mind that');
  await chat.send();
  const first = (f.requests[0].messages as UIMessage[])[0].parts[0] as {
    state: string;
    output: { status: string };
  };
  assert.equal(first.state, 'output-available');
  assert.equal(first.output.status, 'stale');
  assert.deepEqual(sentText(f.requests[0]), ['Never mind that']);
  chat.dispose();
});

test('a saved draft is restored on open and the box is told to take it', async () => {
  const f = coachStore();
  await f.resources.saveDraft('coach-conversation.v1:general', {
    input: 'A kept note',
    threadId: null,
    messages: [],
  });
  const chat = f.open();
  const before = chat.getSnapshot().inputRevision;
  await chat.initialize();
  assert.equal(chat.getSnapshot().input, 'A kept note');
  assert.ok(chat.getSnapshot().inputRevision > before);
  chat.dispose();
});

test('kill and reopen mid-typing: the text is back after the pause saved it', async () => {
  const f = coachStore(),
    chat = f.open();
  await chat.initialize();
  chat.input('Half typed idea');
  await pause(450);
  assert.ok(f.writes.some((w) => w.key.startsWith(PREFIX)), 'the pause saved');
  const reopened = f.open();
  await reopened.initialize();
  assert.equal(reopened.getSnapshot().input, 'Half typed idea');
  chat.dispose();
  reopened.dispose();
});

test('opening another conversation puts its text in the box', async () => {
  const f = coachStore(),
    chat = f.open();
  await chat.initialize();
  chat.input('A draft I keep');
  await chat.newConversation();
  assert.equal(chat.getSnapshot().input, '');
  const kept = chat.getSnapshot().localThreads[0];
  assert.equal(kept.frame.input, 'A draft I keep');
  const revision = chat.getSnapshot().inputRevision;
  await chat.open(kept.id);
  assert.equal(chat.getSnapshot().input, 'A draft I keep');
  assert.ok(chat.getSnapshot().inputRevision > revision);
  chat.dispose();
});
