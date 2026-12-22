import assert from 'node:assert/strict';
import test from 'node:test';
import { coachAnnouncement, type CoachSpoken } from '../src/features/coach/data/announcements.ts';

// #4353 item 5: Coach's reply and its errors are spoken.
const idle: CoachSpoken = { busy: false, error: null, reply: null };
const thinking: CoachSpoken = { busy: true, error: null, reply: null };

test('a finished reply is announced with the start of its text', () => {
  assert.equal(
    coachAnnouncement(thinking, { busy: false, error: null, reply: 'Keep the load the same this week.' }),
    'Coach replied: Keep the load the same this week.',
  );
});

test('a long reply is cut at a word, not read out in full', () => {
  const long = 'word '.repeat(200);
  const said = coachAnnouncement(thinking, { busy: false, error: null, reply: long })!;
  assert.ok(said.length < 230 && said.endsWith('…'));
});

test('a new error is announced', () => {
  assert.equal(
    coachAnnouncement(thinking, { busy: false, error: 'Coach is busy. Wait a moment, then retry.', reply: null }),
    'Coach: Coach is busy. Wait a moment, then retry.',
  );
});

test('the same error is not announced twice', () => {
  const failed: CoachSpoken = { busy: false, error: 'Coach is busy.', reply: null };
  assert.equal(coachAnnouncement(failed, failed), null);
});

test('nothing is announced on the first render or while the reply streams', () => {
  assert.equal(coachAnnouncement(undefined, { busy: false, error: null, reply: 'Old reply' }), null);
  assert.equal(coachAnnouncement(thinking, { busy: true, error: null, reply: 'Partial' }), null);
  assert.equal(coachAnnouncement(idle, idle), null);
});

test('a reply that failed mid-way announces the error, not the half reply', () => {
  const said = coachAnnouncement(thinking, { busy: false, error: 'Stopped.', reply: 'Half a rep' });
  assert.equal(said, 'Coach: Stopped.');
});
