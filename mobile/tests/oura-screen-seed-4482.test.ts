import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { ouraConnectionSpec, savedOuraStatus } from '../src/features/devices/data/oura.ts';
import { sqliteFixture } from './storage-fixture.ts';

// #4482 item 4: the Oura screen seeds from the five-minute view the feed provider already holds,
// parsed with the screen's own schema, so a repeat visit paints the status before any request.
async function open(t: { after: (fn: () => void) => void }, answer: unknown) {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = await createLocalStorage(db.database);
  const requests: string[] = [];
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: null,
    get: async (path: string) => (requests.push(path), answer),
    post: async () => ({}),
    put: async () => ({}),
  };
  const resources = new WorkoutResources(storage.account('https://example.com', 'one'), connection);
  t.after(() => resources.cancel());
  return { resources, requests };
}
const connected = { connected: true, scope: 'daily', expiresAt: null, lastDataAt: '2026-01-02T03:04:05Z' };

test('nothing held yet: no seed, so the screen reads as it did', async (t) => {
  const { resources, requests } = await open(t, connected);
  assert.equal(savedOuraStatus(resources), null);
  assert.equal(savedOuraStatus(null), null);
  assert.deepEqual(requests, []);
});

test('the second open within the view paints the held status with no request', async (t) => {
  const { resources, requests } = await open(t, connected);
  await resources.load(ouraConnectionSpec);
  assert.equal(requests.length, 1);
  const seed = savedOuraStatus(resources);
  assert.equal(seed?.connected, true);
  assert.equal(seed?.lastDataAt, '2026-01-02T03:04:05Z');
  assert.equal(savedOuraStatus(resources)?.connected, true);
  assert.equal(requests.length, 1, 'seeding sent nothing');
});

test('a held copy the screen cannot read is no seed', async (t) => {
  for (const answer of [{ nope: 1 }, 'x', null, { connected: 'yes', scope: null, expiresAt: null }]) {
    const { resources } = await open(t, answer);
    await resources.load(ouraConnectionSpec).catch(() => {});
    assert.equal(savedOuraStatus(resources), null, JSON.stringify(answer));
  }
});

test('a status read ends only its own spinner, and the buttons wait for the first read', async () => {
  const { busyAfterStatusRead, ouraActionsReady } = await import('../src/features/devices/data/oura.ts');
  // The mount read lands while the person's connect or disconnect is still out: its label stays.
  assert.equal(busyAfterStatusRead('connect'), 'connect');
  assert.equal(busyAfterStatusRead('disconnect'), 'disconnect');
  assert.equal(busyAfterStatusRead('status'), null);
  assert.equal(busyAfterStatusRead(null), null);
  // A saved status draws the card at once, but nothing can be pressed until the server has answered.
  assert.equal(ouraActionsReady(null, false), false);
  assert.equal(ouraActionsReady(null, true), true);
  assert.equal(ouraActionsReady('connect', true), false);
  assert.equal(ouraActionsReady('status', true), false);
});
