import assert from 'node:assert/strict';
import test from 'node:test';
import { statusAnnouncement, statusDetail } from '../src/shared/ui/status-announcement.ts';

// #4353 item 3: a status icon that turns red or green is announced, once, when it changes.
const none = statusDetail(null, null);
const failed = statusDetail('Password is too short', null);
const saved = statusDetail(null, 'Password changed');

test('an error that appears is announced with the label and its sentence', () => {
  assert.equal(statusAnnouncement('Password', none, failed), 'Password unavailable: Password is too short');
});

test('a message that appears is announced as a success', () => {
  assert.equal(statusAnnouncement('Password', none, saved), 'Password: Password changed');
});

test('nothing is announced on first draw, even when a detail is already there', () => {
  assert.equal(statusAnnouncement('Password', undefined, failed), null);
});

test('nothing is announced when the detail has not changed', () => {
  assert.equal(statusAnnouncement('Password', failed, statusDetail('Password is too short')), null);
});

test('nothing is announced when the detail clears', () => {
  assert.equal(statusAnnouncement('Password', failed, none), null);
});

test('a new error replacing an old one is announced again', () => {
  assert.equal(
    statusAnnouncement('Password', failed, statusDetail('Passwords do not match')),
    'Password unavailable: Passwords do not match',
  );
});

test('an error replaced by a message with the same words is a change', () => {
  assert.ok(statusAnnouncement('Sync', statusDetail('Done'), statusDetail(null, 'Done')));
});
