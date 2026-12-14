import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { pendingBy, phoneOnlyBy, phoneOnlyLines } from '../src/features/settings/data/device-uploads.ts';

const set = (done: boolean) => ({ completedAt: done ? 1_700_000_000_000 : null });
const workout = (status: string, ...sets: boolean[]) => ({ status, exercises: [{ sets: sets.map(set) }] });

test('recorded sets of an unfinished workout are counted, planned sets and finished workouts are not', () => {
  const journal = { data: { workouts: [workout('active', true, true, false), workout('completed', true, true, true)] } };
  assert.equal(phoneOnlyBy({ journal, trialNotes: 0 })['Unfinished workout'], 2);
  assert.deepEqual(phoneOnlyLines({ journal, trialNotes: 0 }), [
    'Unfinished workout: 2 sets on this phone only until you finish it.',
  ]);
});

test('Trials notes show only when there are some', () => {
  const journal = { data: { workouts: [] } };
  assert.deepEqual(phoneOnlyLines({ journal, trialNotes: 0 }), []);
  assert.deepEqual(phoneOnlyLines({ journal, trialNotes: 3 }), ['Trials notes on this phone only: 3.']);
});

test('the upload tally Sync now checks never holds a count it cannot clear', () => {
  const source = readFileSync(new URL('../src/features/settings/data/device-uploads.ts', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('export function pendingBy'), source.indexOf('export function pendingChanges'));
  assert.doesNotMatch(body, /Unfinished|Trials/);
  assert.equal(typeof pendingBy, 'function');
});

test('both screens show the lines', () => {
  for (const file of ['components/SignOutSheet.tsx', 'screens/DataSyncScreen.tsx']) {
    const source = readFileSync(new URL(`../src/features/settings/${file}`, import.meta.url), 'utf8');
    assert.match(source, /actions\.phoneOnly\.map/, file);
  }
});
