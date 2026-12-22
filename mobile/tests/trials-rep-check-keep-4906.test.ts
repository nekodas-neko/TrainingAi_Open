import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { madeUpResult } from './fixtures/rep-check-result.ts';
import { KEEP_MS, KEPT_KEY, keepResult, keptResult, liveKept, pruneKept } from '../src/features/trials/data/rep-check-kept.ts';

// Local midday in Sydney on a made-up day, held for every test and released after it (#4855, #4901).
const NOW = Date.UTC(2026, 11, 22, 1, 0, 0);
beforeEach(() => mock.timers.enable({ apis: ['Date'], now: NOW }));
afterEach(() => mock.timers.reset());

function phone() {
  const values = new Map<string, string>();
  return {
    values,
    storage: {
      get: async (key: string) => values.get(key) ?? null,
      set: async (key: string, value: string) => void values.set(key, value),
      remove: async (key: string) => void values.delete(key),
    },
  };
}

test('keeping a result stores numbers only: no video, path, name or address', async () => {
  const { values, storage } = phone();
  await keepResult(storage, keptResult(madeUpResult({ scale: true }), 14_000, Date.now()));
  assert.deepEqual([...values.keys()], [KEPT_KEY]);
  const [entry] = JSON.parse(values.get(KEPT_KEY)!);
  assert.equal(entry.reps.length, 5);
  assert.deepEqual(Object.keys(entry.reps[1]).sort(), ['dipMs', 'driftM', 'driveMs', 'kneeDeg', 'lockoutMs', 'loweringMs', 'number', 'range', 'score', 'speedMps', 'speedToBest']);
  const leaves: unknown[] = [];
  const walk = (value: unknown): void => void (value && typeof value === 'object' ? Object.values(value).forEach(walk) : leaves.push(value));
  walk(entry);
  assert.ok(leaves.every((leaf) => typeof leaf === 'number'));
});

test('a figure the result does not have is not stored', async () => {
  const entry = keptResult(madeUpResult(), 14_000, Date.now());
  assert.equal('speedMps' in entry.reps[0]!, false);
  assert.equal('driftM' in entry.reps[0]!, false);
});

test('kept numbers are gone after 14 days, from the phone and not just from view', async () => {
  const { values, storage } = phone();
  await keepResult(storage, keptResult(madeUpResult(), 14_000, Date.now()));
  mock.timers.setTime(NOW + KEEP_MS - 1);
  await pruneKept(storage, Date.now());
  assert.equal(liveKept(values.get(KEPT_KEY)!, Date.now()).length, 1);
  mock.timers.setTime(NOW + KEEP_MS);
  await pruneKept(storage, Date.now());
  assert.equal(values.has(KEPT_KEY), false);
  assert.equal(KEEP_MS, 14 * 24 * 3_600_000);
});

test('keeping another result drops the expired one, and what cannot be read counts as nothing', async () => {
  const { values, storage } = phone();
  await keepResult(storage, keptResult(madeUpResult(), 14_000, Date.now() - KEEP_MS));
  await keepResult(storage, keptResult(madeUpResult(), 9_000, Date.now()));
  assert.deepEqual(liveKept(values.get(KEPT_KEY)!, Date.now()).map((kept) => kept.clipMs), [9_000]);
  values.set(KEPT_KEY, '{not json');
  await pruneKept(storage, Date.now());
  assert.equal(values.has(KEPT_KEY), false);
});
