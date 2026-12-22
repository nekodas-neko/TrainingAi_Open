import assert from 'node:assert/strict';
import { test } from 'node:test';
import { conversationSchema } from '../src/features/coach/data/models.ts';
import { coachStore, id, PREFIX } from './fixtures/coach-store.ts';

// #4407 item 3: a typing pause saves only the unsent text, under its own key.
const KEY = 'coach-conversation.v1:general';
const pause = (ms = 450) => new Promise((resolve) => setTimeout(resolve, ms));
const stored = (f: ReturnType<typeof coachStore>, key: string) => {
  const raw = f.values.get(`workout-draft.v1:${key}`);
  return raw ? JSON.parse(raw) : null;
};

test('after a typing pause the saved payload is the text alone, not the messages', async () => {
  const f = coachStore(),
    chat = f.open();
  await chat.initialize();
  await chat.send('First question');
  await chat.saveHistory();
  await chat.checkpoint();
  f.writes.length = 0;
  chat.input('Something half typed');
  chat.input('Something half typed, a little more');
  await pause();
  assert.equal(f.writes.length, 1, 'one write for the pause');
  assert.equal(f.writes[0].key, `${PREFIX}:input`);
  const payload = JSON.parse(f.writes[0].value);
  assert.equal(payload.value, 'Something half typed, a little more');
  assert.equal('messages' in payload, false);
  assert.doesNotMatch(f.writes[0].value, /First question|Noted/);
  chat.dispose();
});

test('the messages are saved when a reply finishes and when a message is sent', async () => {
  const f = coachStore(),
    chat = f.open();
  await chat.initialize();
  f.writes.length = 0;
  await chat.send('Is my plan balanced?');
  await chat.checkpoint();
  const frames = f.writes.filter((w) => w.key === PREFIX);
  assert.ok(frames.length >= 2, 'saved on send and again when the reply finished');
  const last = JSON.parse(frames.at(-1)!.value);
  assert.equal(last.messages.length, 2);
  chat.dispose();
});

test('kill and reopen mid-conversation and mid-typing: messages and text are both back', async () => {
  const f = coachStore(),
    chat = f.open();
  await chat.initialize();
  await chat.send('Plan my week');
  await chat.saveHistory();
  await chat.checkpoint();
  chat.input('and also my meals');
  await pause();
  const reopened = f.open();
  await reopened.initialize();
  assert.equal(reopened.chat.messages.length, 2);
  assert.equal(reopened.getSnapshot().input, 'and also my meals');
  assert.equal(reopened.getSnapshot().threadId, id(51));
  chat.dispose();
  reopened.dispose();
});

test('messages the server never received are still unsaved after a restart and are kept when another opens', async () => {
  const f = coachStore();
  await f.resources.saveDraft(KEY, {
    input: '',
    threadId: id(60),
    synced: false,
    stopped: false,
    messages: [{ id: id(61), role: 'user', parts: [{ type: 'text', text: 'Unsynced question' }] }],
  });
  const chat = f.open();
  await chat.initialize();
  chat.input('typed after');
  await pause();
  const reopened = f.open();
  await reopened.initialize();
  assert.equal(reopened.getSnapshot().input, 'typed after');
  assert.equal(reopened.chat.messages.length, 1);
  await reopened.newConversation();
  await reopened.checkpoint();
  assert.equal(stored(f, KEY).synced, true, 'the new, empty conversation counts as saved');
  assert.equal(reopened.getSnapshot().localThreads[0].unsaved, true);
  assert.equal(reopened.getSnapshot().localThreads[0].title, 'Unsynced question');
  chat.dispose();
  reopened.dispose();
});

test('a conversation saved in the single-key shape of the last release still opens, draft and all', async () => {
  const f = coachStore();
  await f.resources.saveDraft(KEY, {
    input: 'An old draft',
    threadId: id(60),
    synced: true,
    stopped: false,
    messages: [{ id: id(61), role: 'user', parts: [{ type: 'text', text: 'Earlier' }] }],
  });
  const chat = f.open();
  await chat.initialize();
  assert.equal(chat.getSnapshot().input, 'An old draft');
  assert.equal(chat.chat.messages.length, 1);
  chat.dispose();
});

test('the newer of the two saved copies of the text wins, either way round', async () => {
  const f = coachStore();
  await f.resources.saveDraft(KEY, { input: 'from frame', inputAt: 500, threadId: null, messages: [] });
  await f.resources.saveDraft(`${KEY}:input`, { value: 'typed later', at: 900 });
  let chat = f.open();
  await chat.initialize();
  assert.equal(chat.getSnapshot().input, 'typed later');
  chat.dispose();
  await f.resources.saveDraft(`${KEY}:input`, { value: 'typed earlier', at: 100 });
  chat = f.open();
  await chat.initialize();
  assert.equal(chat.getSnapshot().input, 'from frame');
  chat.dispose();
});

test('a send clears the text for good: an older typed copy does not come back', async () => {
  const f = coachStore(),
    chat = f.open();
  await chat.initialize();
  chat.input('about to send');
  await pause();
  await chat.send();
  await chat.checkpoint();
  const reopened = f.open();
  await reopened.initialize();
  assert.equal(reopened.getSnapshot().input, '');
  chat.dispose();
  reopened.dispose();
});

test('an unreadable copy of the text does not cost the conversation', async () => {
  const f = coachStore();
  await f.resources.saveDraft(KEY, {
    input: '',
    threadId: null,
    messages: [{ id: id(61), role: 'user', parts: [{ type: 'text', text: 'Kept' }] }],
  });
  f.values.set(`workout-draft.v1:${KEY}:input`, '{not json');
  const chat = f.open();
  await chat.initialize();
  assert.equal(chat.chat.messages.length, 1);
  assert.equal(chat.getSnapshot().localError, null);
  chat.dispose();
});

test('what the last release reads from storage written by this one: the messages, and the text as of the last full save', async () => {
  const f = coachStore(),
    chat = f.open();
  await chat.initialize();
  chat.input('saved with the messages');
  await chat.checkpoint();
  chat.input('typed after, saved alone');
  await pause();
  // The last release's reader: this schema without the field added here, and no knowledge of `:input`.
  const lastRelease = conversationSchema.omit({ inputAt: true });
  const read = lastRelease.parse(stored(f, KEY));
  assert.equal(read.input, 'saved with the messages');
  assert.equal(read.messages.length, 0);
  assert.equal(stored(f, `${KEY}:input`).value, 'typed after, saved alone');
  chat.dispose();
});
