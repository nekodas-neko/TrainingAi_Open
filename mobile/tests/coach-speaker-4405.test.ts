import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bubbleLabel } from '../src/features/coach/data/speaker.ts';
import { coachAnnouncement } from '../src/features/coach/data/announcements.ts';

// #4405 item 6.
test('your message is labelled "You:"', () => {
  assert.deepEqual(bubbleLabel(true, 'How was my week?'), {
    label: 'You: How was my week?',
    whole: true,
  });
});
test('a reply is labelled "Coach:" with the markdown marks left out', () => {
  const { label, whole } = bubbleLabel(false, '**Good** week.\n\n- add water\n- sleep');
  assert.equal(label, 'Coach: Good week. add water sleep');
  assert.equal(whole, true);
});
test('a reply with a link is not collapsed into one element, so the link stays reachable', () => {
  assert.equal(bubbleLabel(false, 'See [the guide](https://example.com/a).').whole, false);
});
test('a streamed reply is still announced once, not per update', () => {
  const thinking = { busy: true, error: null, reply: 'Part' };
  assert.equal(coachAnnouncement(thinking, { busy: true, error: null, reply: 'Part of it' }), null);
  const done = { busy: false, error: null, reply: 'Part of it, done.' };
  assert.equal(coachAnnouncement(thinking, done), 'Coach replied: Part of it, done.');
  assert.equal(coachAnnouncement(done, done), null);
});
