import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import type { ScopedStorage } from '../src/core/storage/LocalStorage.ts';
import { MOVED_TRIALS, TRIAL_IDS, trialById } from '../src/features/trials/registry.ts';
import { NOTE_MAX, TRIALS_KEY, movedNotes, parseTrialState, readTrialState, trialNotesCount, updateTrial } from '../src/features/trials/data/trial-state.ts';

// #4612: a note or a Keep / Drop on a Trial that moved out of the hub stays readable and counted. Made-up notes.
const dom = await loadDom([
  { from: here('../../src/features/trials/components/MovedNotes.tsx'), to: here('./trials-moved-stubs.ts'), specifiers: ['../../../shared/ui'] },
]);
const { MovedNotes } = await import('../src/features/trials/components/MovedNotes.tsx');
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

const record = (over: Record<string, unknown> = {}) => ({ on: false, lastOpened: null, verdict: null, note: '', ...over });
const long = 'y'.repeat(NOTE_MAX);
const raw = JSON.stringify({ 'movement-balance': record({ note: long }), 'program-sheet': record({ verdict: 'drop' }) });

test('the moved Trials are not in the hub, and both keep what was typed or answered', () => {
  for (const moved of MOVED_TRIALS) assert.equal(trialById(moved.id), null);
  const notes = movedNotes(parseTrialState(raw));
  assert.deepEqual(notes.map((n) => [n.name, n.record.verdict, n.record.note]), [['Movement balance', null, long], ['Program sheet', 'drop', '']]);
});

test('a record with neither a note nor an answer shows nothing and counts nothing', () => {
  const state = parseTrialState(JSON.stringify({ 'movement-balance': record({ on: true, lastOpened: '2026-12-02', note: '  ' }) }));
  assert.deepEqual(movedNotes(state), []);
  assert.equal(trialNotesCount(state), 0);
});

test('the phone-only count includes them', () => {
  assert.equal(trialNotesCount(parseTrialState(raw)), 2);
  assert.equal(trialNotesCount(parseTrialState(JSON.stringify({ ...JSON.parse(raw), [TRIAL_IDS[0]]: record({ note: 'n' }) }))), 3);
});

test('they survive a write, stored as they were, with no extra key', async () => {
  const data = new Map([[TRIALS_KEY, raw]]);
  const storage = { get: async (k: string) => data.get(k) ?? null, set: async (k: string, v: string) => void data.set(k, v) } as unknown as ScopedStorage;
  assert.equal(movedNotes(await updateTrial(storage, TRIAL_IDS[0], { on: true })).length, 2);
  const stored = JSON.parse(data.get(TRIALS_KEY)!);
  assert.deepEqual(stored['movement-balance'], JSON.parse(raw)['movement-balance']);
  assert.equal('moved' in stored, false);
  assert.equal(movedNotes(await readTrialState(storage)).length, 2);
});

test('the row opens to the name, where it went, the answer and the whole note; with none there is no row', async () => {
  await dom.act(async () => dom.root.render(dom.h(MovedNotes, { notes: movedNotes(parseTrialState(raw)) })));
  const text = (globalThis as unknown as { document: Document }).document.body.textContent ?? '';
  for (const part of ['Notes from Trials that moved', 'Movement balance', 'Now in Health', long, 'Program sheet', 'Now in Programs', 'Your answer: Drop']) assert.ok(text.includes(part), part);
  await dom.act(async () => dom.root.render(dom.h(MovedNotes, { notes: [] })));
  assert.equal((globalThis as unknown as { document: Document }).document.body.textContent, '');
});

