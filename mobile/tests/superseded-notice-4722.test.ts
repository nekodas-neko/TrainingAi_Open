import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SUPERSEDED_WARNING, UNSTAMPED_WARNING } from '@trainingai/shared/sync/edited-at';
import type { AccountConnection } from '../src/features/account/session.ts';
import { readPushAnswer } from '../src/core/sync/push-answer.ts';
import { SUPERSEDED_NOTICE } from '../src/core/sync/set-aside.ts';
import { HistoryOutbox } from '../src/features/workouts/data/HistoryOutbox.ts';

const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const op = { id: id(1), domain: 'exercise_log_edit', date: '2026-10-18' };
const memory = () => {
  const values = new Map<string, string>();
  return {
    get: async (key: string) => values.get(key) ?? null,
    set: async (key: string, value: string) => void values.set(key, value),
    remove: async (key: string) => void values.delete(key),
  };
};

test('a warning that names this change as superseded is read; others are ignored', () => {
  const warn = (warning: string, wid = op.id) => ({ processed: 1, errors: [], warnings: [{ ...op, id: wid, warning }] });
  assert.deepEqual(readPushAnswer(op, warn(SUPERSEDED_WARNING)), { kind: 'accepted', superseded: true });
  assert.deepEqual(readPushAnswer(op, warn(SUPERSEDED_WARNING, id(2))), { kind: 'accepted' }, 'another change');
  assert.deepEqual(readPushAnswer(op, warn(UNSTAMPED_WARNING)), { kind: 'accepted' });
  assert.deepEqual(readPushAnswer(op, warn('something new')), { kind: 'accepted' });
  assert.deepEqual(readPushAnswer(op, { processed: 1, errors: [], warnings: 'x' }), { kind: 'accepted' });
});

test('history: a superseded edit leaves the queue and the person is told once, with no value in it', async () => {
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: 'Australia/Brisbane',
    get: async () => ({}),
    post: async (_path: string, body: unknown) => {
      const m = (body as { mutations: { id: string; domain: string; date: string }[] }).mutations[0];
      return { processed: 1, errors: [], warnings: [{ id: m.id, domain: m.domain, date: m.date, warning: SUPERSEDED_WARNING }] };
    },
  } as unknown as AccountConnection;
  let seq = 1;
  const outbox = new HistoryOutbox(memory(), connection, () => id(seq++), () => {}, () => Date.parse('2026-10-18T02:00:00Z'));
  await outbox.initialize();
  await outbox.enqueue('exercise_log_edit', '2026-10-18', { exerciseLogId: id(500), weights: [61], reps: [8] });
  await outbox.sync();
  assert.equal(outbox.getSnapshot().operations.length, 0, 'accepted: it leaves the queue');
  assert.deepEqual(outbox.getSnapshot().setAside, [SUPERSEDED_NOTICE]);
  assert.equal(SUPERSEDED_NOTICE, 'A newer copy on the server kept its version.');
  assert.doesNotMatch(outbox.getSnapshot().setAside.join(), /61|8/);
});
