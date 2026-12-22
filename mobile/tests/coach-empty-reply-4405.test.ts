import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { UIMessage } from 'ai';
import { replyIsEmpty } from '../src/features/coach/data/emptyReply.ts';
import { coachAnnouncement } from '../src/features/coach/data/announcements.ts';

// #4405 item 3. No network, no model.
const user = { id: 'u', role: 'user', parts: [{ type: 'text', text: 'Hello there' }] } as UIMessage;
const reply = (parts: unknown[]) => ({ id: 'a', role: 'assistant', parts }) as UIMessage;

test('a finished reply with no parts, or only blank text, is empty', () => {
  assert.equal(replyIsEmpty([user, reply([])], false), true);
  assert.equal(replyIsEmpty([user, reply([{ type: 'text', text: '  ' }])], false), true);
  assert.equal(replyIsEmpty([user, reply([{ type: 'step-start' }])], false), true);
});
test('a reply still streaming is never empty', () => {
  assert.equal(replyIsEmpty([user, reply([])], true), false);
});
test('a reply with text, or a card waiting for the person, is not empty', () => {
  assert.equal(replyIsEmpty([user, reply([{ type: 'text', text: 'Fine.' }])], false), false);
  const card = {
    type: 'tool-renderChart',
    toolCallId: 'c1',
    state: 'input-available',
    input: {},
  };
  assert.equal(replyIsEmpty([user, reply([card])], false), false);
});
test('a message from the person, or no messages, is not an empty reply', () => {
  assert.equal(replyIsEmpty([user], false), false);
  assert.equal(replyIsEmpty([], false), false);
});
test('the empty-reply sentence is announced once', () => {
  const thinking = { busy: true, error: null, reply: '' };
  const said = { busy: false, error: 'Coach did not answer. Retry to get a reply.', reply: '' };
  assert.equal(coachAnnouncement(thinking, said), `Coach: ${said.error}`);
  assert.equal(coachAnnouncement(said, said), null);
});
