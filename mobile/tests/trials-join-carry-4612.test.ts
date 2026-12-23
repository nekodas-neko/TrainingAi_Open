import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ScopedStorage } from '../src/core/storage/LocalStorage.ts';
import { TRIAL_IDS, type TrialJoin } from '../src/features/trials/registry.ts';
import { parseHub } from '../src/features/trials/data/hub-memory.ts';
import { NOTE_MAX, TRIALS_KEY, carriedRecord, offTrial, parseTrialState, readTrialState, updateTrial } from '../src/features/trials/data/trial-state.ts';

// #4612: what the hub kept about old Trials carries over to the joined one. Made-up ids and notes; the real
// joins are in the registry, and `into` here is a Trial that exists so the state has a place for it.
const into = 'rep-check';
const join: TrialJoin = {
  into,
  from: [
    { id: 'old-a', name: 'Old A', screen: 'more-trial-old-a' },
    { id: 'old-b', name: 'Old B', screen: 'more-trial-old-b' },
  ],
};
const record = (over: Record<string, unknown> = {}) => ({ on: false, lastOpened: null, verdict: null, note: '', ...over });

function memory(initial: Record<string, string> = {}, failSet = false) {
  const data = new Map(Object.entries(initial));
  const storage = {
    get: async (key: string) => data.get(key) ?? null,
    set: async (key: string, value: string) => {
      if (failSet) throw new Error('killed');
      data.set(key, value);
    },
    remove: async (key: string) => void data.delete(key),
  } as unknown as ScopedStorage;
  return { storage, data };
}

test('on if any old one was on, the latest last-opened, notes each after its old name', () => {
  for (const [a, b] of [[false, false], [true, false], [false, true], [true, true]]) {
    const carried = carriedRecord(
      { 'old-a': record({ on: a, lastOpened: '2026-12-02', note: 'first note' }), 'old-b': record({ on: b, lastOpened: '2026-12-09', note: 'second note' }) },
      join,
    );
    assert.deepEqual(carried, { on: a || b, lastOpened: '2026-12-09', verdict: null, note: 'Old A: first note\nOld B: second note' });
  }
});

test('one kept record, none, and empty notes', () => {
  assert.deepEqual(carriedRecord({ 'old-b': record({ on: true }) }, join), record({ on: true }));
  assert.equal(carriedRecord({ other: record({ on: true }) }, join), null);
  assert.equal(carriedRecord({ 'old-a': 'nonsense', 'old-b': 7 }, join), null);
});

test('a verdict they agree on carries; a disagreement picks neither and keeps both in words', () => {
  assert.equal(carriedRecord({ 'old-a': record({ verdict: 'drop' }), 'old-b': record() }, join)?.verdict, 'drop');
  const split = carriedRecord({ 'old-a': record({ verdict: 'keep', note: 'n' }), 'old-b': record({ verdict: 'drop' }) }, join);
  assert.equal(split?.verdict, null);
  assert.equal(split?.note, 'Old A (Keep): n\nOld B (Drop)');
});

test('notes too long for one note are not cut: all of them are kept to read', () => {
  const long = 'x'.repeat(NOTE_MAX - 10);
  const carried = carriedRecord({ 'old-a': record({ note: long }), 'old-b': record({ note: 'tail that must survive' }) }, join)!;
  assert.equal(carried.note, '');
  assert.equal(carried.earlier, `Old A: ${long}\nOld B: tail that must survive`);
});

test('a damaged entry is skipped, and damaged storage is left as it is', async () => {
  assert.deepEqual(carriedRecord({ 'old-a': null, 'old-b': record({ on: true, lastOpened: 'soon' }) }, join), record({ on: true }));
  const { storage, data } = memory({ [TRIALS_KEY]: '{half' });
  await assert.rejects(readTrialState(storage));
  await assert.rejects(updateTrial(storage, into, { on: true }));
  assert.equal(data.get(TRIALS_KEY), '{half');
});

test('a write keeps every retired record as it was, so nothing is lost on the first save', async () => {
  const old = record({ on: true, note: 'typed once', verdict: 'keep' });
  const { storage, data } = memory({ [TRIALS_KEY]: JSON.stringify({ 'old-a': old }) });
  await updateTrial(storage, TRIAL_IDS[0], { on: true });
  await updateTrial(storage, TRIAL_IDS[0], { note: 'again' });
  assert.deepEqual(JSON.parse(data.get(TRIALS_KEY)!)['old-a'], old);
});

test('carried once: after the joined record is stored, the old ones no longer speak', () => {
  const saved = { 'old-a': record({ on: true, note: 'before' }) };
  const first = parseTrialState(JSON.stringify(saved), [join]);
  assert.equal(first[into].on, true);
  const after = parseTrialState(JSON.stringify({ ...saved, ...first, [into]: { ...first[into], on: false, note: '' } }), [join]);
  assert.deepEqual(after[into], offTrial());
});

test('killed before or during the write, the next read carries the same thing', async () => {
  const raw = JSON.stringify({ 'old-a': record({ on: true, note: 'n' }) });
  const { storage, data } = memory({ [TRIALS_KEY]: raw }, true);
  await assert.rejects(updateTrial(storage, into, { lastOpened: '2026-12-22' }));
  assert.equal(data.get(TRIALS_KEY), raw);
  assert.deepEqual(parseTrialState(raw, [join]), parseTrialState(raw, [join]));
  assert.equal(parseTrialState(raw, [join])[into].note, 'Old A: n');
});

test('the joined Trial is not tagged new to someone who had seen an old one', () => {
  assert.deepEqual(parseHub(JSON.stringify({ open: [], seen: ['old-b'] }), [join]).seen, ['old-b', into]);
  assert.deepEqual(parseHub(JSON.stringify({ open: [], seen: [TRIAL_IDS[0]] }), [join]).seen, [TRIAL_IDS[0]]);
});

test('a healthy value from before the joined Trials takes no damaged-copy slot', async () => {
  const older = JSON.stringify({ [TRIAL_IDS[0]]: record({ on: true, note: 'n' }), 'plate-loader': record({ note: 'joined' }), 'program-sheet': record({ verdict: 'keep' }) });
  const { storage, data } = memory({ [TRIALS_KEY]: older });
  await readTrialState(storage);
  await updateTrial(storage, TRIAL_IDS[1], { on: true });
  assert.equal(data.has(`${TRIALS_KEY}.damaged`), false);
});

test('a value whose entry would lose something is still copied first', async () => {
  for (const entry of ['nonsense', record({ note: 'x'.repeat(NOTE_MAX + 1) }), record({ lastOpened: 'soon' })]) {
    const raw = JSON.stringify({ [TRIAL_IDS[0]]: entry });
    const { storage, data } = memory({ [TRIALS_KEY]: raw });
    await readTrialState(storage);
    assert.equal(JSON.parse(data.get(`${TRIALS_KEY}.damaged`)!)[0].raw, raw);
  }
});
