import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import {
  CHECKLIST_KEY,
  MAX_ITEMS,
  MAX_ITEM_CHARS,
  addItem,
  checklistFacts,
  emptyChecklist,
  lastFoodFact,
  parseChecklist,
  readChecklist,
  removeItem,
  saveChecklist,
  sleepFact,
  tickedToday,
  toggleItem,
  topSetText,
  type ChecklistState,
} from '../src/features/trials/data/checklist.ts';
import { TRIAL_VIEWS, forgetTrialViews } from '../src/features/trials/data/trial-resources.ts';
import { switchOffNoteFor } from '../src/features/trials/data/trial-switch.ts';
import { TRIALS } from '../src/features/trials/registry.ts';
import { sqliteFixture } from './storage-fixture.ts';

const fill = (...texts: string[]): ChecklistState =>
  texts.reduce((state, text) => {
    const result = addItem(state, text);
    assert.ok(result.ok, text);
    return result.state;
  }, emptyChecklist());
const lift = (id: string | null, startedAt: string, min: number) => ({
  sessionId: id,
  pausedSec: null,
  startedAt,
  endedAt: new Date(new Date(startedAt).getTime() + min * 60_000).toISOString(),
});
const NOW = Date.parse('2026-12-16T10:00:00Z');
const SESSION = { id: 'upper-b', name: 'Upper B', firstLift: { name: 'Back Squat', lastWeights: [60, 100, 80], lastReps: [8, 5, 6], lastDate: '2026-12-09' } };
const HISTORY = [58, 56, 60, 61].map((m, i) => lift('upper-b', `2026-12-0${i + 1}T09:00:00Z`, m));

test('a full history: all four facts and the ticks, read as one', () => {
  const facts = checklistFacts({
    session: SESSION,
    lifts: HISTORY,
    food: lastFoodFact([{ date: '2026-12-16', held: true, loggedAt: ['2026-12-16T07:50:00Z', '2026-12-16T06:00:00Z'] }], NOW),
    sleep: sleepFact([{ date: '2026/12/16', durationHours: 7.14 }], '2026-12-16'),
    now: NOW,
    ticked: 3,
    total: 4,
  });
  assert.equal(facts.session, 'Next session: Upper B, usually 59 min.');
  assert.equal(facts.food, 'Last food 2 h 10 min ago.');
  assert.equal(facts.sleep, 'Slept 7.1 h.');
  assert.equal(facts.topSet, 'Last time, Back Squat: 100 kg × 5, 9 Dec.');
  assert.equal(facts.ticks, '3 of 4 ticked.');
  assert.equal(facts.label, `${facts.session} ${facts.food} ${facts.sleep} ${facts.topSet} ${facts.ticks}`, 'TalkBack hears every line together');
  assert.doesNotMatch(facts.label.toLowerCase(), /should|try to|good|bad|enough sleep/);
});

test('a short history: the usual length says how many sessions it has, and a lift with no earlier set says so', () => {
  const facts = checklistFacts({
    session: { ...SESSION, firstLift: { name: 'Back Squat', lastWeights: [] } },
    lifts: HISTORY.slice(0, 2),
    food: { kind: 'none' },
    sleep: { kind: 'partial' },
    now: NOW,
    ticked: 0,
    total: 0,
  });
  assert.equal(facts.session, 'Next session: Upper B. Not enough sessions yet: 2 of at least 3 for its usual length.');
  assert.equal(facts.food, 'No food logged today or yesterday.');
  assert.equal(facts.sleep, 'Last night’s sleep is not fully recorded.');
  assert.equal(facts.topSet, 'No earlier set logged for Back Squat.');
  assert.equal(facts.ticks, 'Nothing on your list yet.');
});

test('an empty one, and reads that failed, each say so in their own line', () => {
  const facts = checklistFacts({ session: null, lifts: null, food: { kind: 'unread' }, sleep: { kind: 'unread' }, now: NOW, ticked: 0, total: 2 });
  assert.equal(facts.session, 'Next session: none planned.');
  assert.equal(facts.food, 'Your food log could not be read.');
  assert.equal(facts.sleep, 'Last night’s sleep could not be read.');
  assert.equal(facts.topSet, null);
  const failed = checklistFacts({ session: SESSION, lifts: null, food: { kind: 'none' }, sleep: { kind: 'none' }, now: NOW, ticked: 0, total: 1 });
  assert.equal(failed.session, 'Next session: Upper B. Its usual length could not be read.');
  assert.equal(failed.sleep, 'No sleep recorded for last night.');
});

test('the usual length matches by program session id: another session’s workouts do not count', () => {
  const lifts = [...HISTORY.map((l) => ({ ...l, sessionId: 'lower-a' })), lift('upper-b', '2026-12-10T09:00:00Z', 70)];
  const facts = checklistFacts({ session: SESSION, lifts, food: { kind: 'none' }, sleep: { kind: 'none' }, now: NOW, ticked: 0, total: 0 });
  assert.match(facts.session, /1 of at least 3/);
});

test('the last food is the latest time not ahead of the clock; no day read is unread, a day read with none is none', () => {
  assert.deepEqual(lastFoodFact([], NOW), { kind: 'unread' });
  assert.deepEqual(lastFoodFact([{ date: '2026-12-16', held: false, loggedAt: [] }, { date: '2026-12-15', held: false, loggedAt: [] }], NOW), { kind: 'unread' });
  assert.deepEqual(lastFoodFact([{ date: '2026-12-16', held: true, loggedAt: [] }], NOW), { kind: 'none' });
  assert.deepEqual(lastFoodFact([{ date: '2026-12-16', held: true, loggedAt: ['nonsense', '2026-12-16T12:00:00Z'] }], NOW), { kind: 'none' }, 'a time ahead of the clock is not eaten yet');
  assert.deepEqual(lastFoodFact([{ date: '2026-12-15', held: true, loggedAt: ['2026-12-15T11:00:00Z'] }, { date: '2026-12-16', held: false, loggedAt: [] }], NOW), { kind: 'at', at: Date.parse('2026-12-15T11:00:00Z') });
  const just = checklistFacts({ session: null, lifts: [], food: { kind: 'at', at: NOW - 20_000 }, sleep: { kind: 'none' }, now: NOW, ticked: 0, total: 0 });
  assert.equal(just.food, 'Last food just now.');
});

test('sleep is the night that ended today, and an unfinished or empty one is not a number', () => {
  assert.deepEqual(sleepFact(null, '2026-12-16'), { kind: 'unread' });
  assert.deepEqual(sleepFact([], '2026-12-16'), { kind: 'none' });
  assert.deepEqual(sleepFact([{ date: '2026-12-15', durationHours: 8 }], '2026-12-16'), { kind: 'none' }, 'yesterday’s night is not last night’s');
  assert.deepEqual(sleepFact([{ date: '2026-12-16', durationHours: 0 }], '2026-12-16'), { kind: 'none' });
  assert.deepEqual(sleepFact([{ date: '2026-12-16', durationHours: 6, provisional: true }], '2026-12-16'), { kind: 'partial' });
  assert.deepEqual(sleepFact([{ date: '2026-12-16', durationHours: 6, partialNightAt: '2026-12-16T05:00:00Z' }], '2026-12-16'), { kind: 'partial' });
});

test('the top set is the heaviest one from last time, with its reps and day when it has them', () => {
  assert.equal(topSetText({ name: 'Bench', lastWeights: [60, 62.5, 62.5], lastReps: [8, 6, 5], lastDate: '2026-12-09' }), '62.5 kg × 6, 9 Dec');
  assert.equal(topSetText({ name: 'Bench', lastWeights: [60] }), '60 kg');
  assert.equal(topSetText({ name: 'Bench', lastWeights: [Number.NaN, -5, 0] }), null);
  assert.equal(topSetText({ name: 'Bench', lastWeights: [] }), null);
});

test('ticks are for today only: at midnight every item reads unticked, and a tick on the new day starts fresh', () => {
  let state = fill('water bottle', 'strap charged', 'shoes');
  state = toggleItem(state, 'c1', '2026-12-16');
  state = toggleItem(state, 'c2', '2026-12-16');
  assert.deepEqual([...tickedToday(state, '2026-12-16')].sort(), ['c1', 'c2']);
  assert.equal(tickedToday(state, '2026-12-17').size, 0, 'the next local day has none ticked');
  assert.deepEqual([...tickedToday(state, '2026-12-16')].sort(), ['c1', 'c2'], 'and nothing was erased: the day it was made still reads');
  const nextDay = toggleItem(state, 'c3', '2026-12-17');
  assert.deepEqual([...tickedToday(nextDay, '2026-12-17')], ['c3'], 'yesterday’s ticks never carry into a new day');
  assert.equal(nextDay.ticks.day, '2026-12-17');
  assert.equal(tickedToday(toggleItem(state, 'c1', '2026-12-16'), '2026-12-16').has('c1'), false, 'a second tap unticks');
  assert.equal(toggleItem(state, 'nope', '2026-12-16'), state, 'an id that is not on the list changes nothing');
});

test('a session that crosses midnight: the tick count follows the local day, and the usual length is not cut at midnight', () => {
  // Evening of 16 Dec in Brisbane: ticks made at 23:50. At 00:10 on the 17th the list reads unticked.
  const state = toggleItem(fill('shoes'), 'c1', '2026-12-16');
  assert.equal(tickedToday(state, '2026-12-16').size, 1);
  assert.equal(tickedToday(state, '2026-12-17').size, 0);
  // Workouts that began at 23:30 and ended at 00:30 local (13:30 to 14:30 UTC) are an hour long each.
  const late = [1, 2, 3].map((d) => lift('upper-b', `2026-12-0${d}T13:30:00Z`, 60));
  const facts = checklistFacts({ session: SESSION, lifts: late, food: { kind: 'none' }, sleep: { kind: 'none' }, now: NOW, ticked: 1, total: 1 });
  assert.equal(facts.session, 'Next session: Upper B, usually 60 min.');
});

test('the list is bound: 15 items of 40 characters, no empty or repeated item, whitespace collapsed', () => {
  let state = emptyChecklist();
  for (let i = 1; i <= MAX_ITEMS; i += 1) {
    const result = addItem(state, `item ${i}`);
    assert.ok(result.ok);
    if (result.ok) state = result.state;
  }
  const full = addItem(state, 'one more');
  assert.equal(full.ok, false);
  assert.match(full.ok ? '' : full.reason, /up to 15 items/);
  const small = fill('shoes');
  assert.equal(addItem(small, '   ').ok, false);
  assert.equal(addItem(small, 'x'.repeat(MAX_ITEM_CHARS + 1)).ok, false);
  assert.equal(addItem(small, 'x'.repeat(MAX_ITEM_CHARS)).ok, true);
  const repeat = addItem(small, '  SHOES ');
  assert.equal(repeat.ok, false);
  assert.match(repeat.ok ? '' : repeat.reason, /already on the list/);
  const spaced = addItem(small, '  pre   workout\n snack ');
  assert.equal(spaced.ok && spaced.state.items[1].text, 'pre workout snack');
  // Removing an item takes its tick with it, and its id is not reused by a ticked one.
  const ticked = toggleItem(fill('a', 'b'), 'c2', '2026-12-16');
  const after = removeItem(ticked, 'c2');
  assert.deepEqual(after.ticks.ids, []);
  const again = addItem(after, 'c');
  assert.equal(again.ok && again.state.items.at(-1)!.id, 'c2');
  assert.equal(tickedToday(again.ok ? again.state : after, '2026-12-16').size, 0, 'a new item never inherits a removed item’s tick');
});

test('a damaged saved list is cut to its limits one item at a time, and garbage is an empty list', () => {
  assert.deepEqual(parseChecklist(null), emptyChecklist());
  assert.deepEqual(parseChecklist('not json'), emptyChecklist());
  assert.deepEqual(parseChecklist('[1]'), emptyChecklist());
  const many = Array.from({ length: 30 }, (_, i) => ({ id: `c${i + 1}`, text: `item ${i + 1}` }));
  const parsed = parseChecklist(JSON.stringify({ items: [...many, { id: 'c1', text: 'twin' }, 7, { id: 'x', text: 'y'.repeat(41) }], ticks: { day: '2026-12-16', ids: ['c1', 'c20', 'gone'] } }));
  assert.equal(parsed.items.length, MAX_ITEMS);
  assert.deepEqual(parsed.ticks.ids, ['c1'], 'a tick for an item that is not kept is dropped');
  assert.deepEqual(parseChecklist(JSON.stringify({ items: [{ id: 'a', text: '  ' }, { id: 'b', text: 'ok' }], ticks: { day: 'yesterday', ids: ['b'] } })), { items: [{ id: 'b', text: 'ok' }], ticks: { day: null, ids: ['b'] } });
});

test('the list is kept per account and survives switching the Trial off', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const store = await createLocalStorage(db.database);
  const one = store.account('https://example.com', 'one');
  const two = store.account('https://example.com', 'two');
  const state = toggleItem(fill('water bottle', 'shoes'), 'c1', '2026-12-16');
  await saveChecklist(one, state);
  assert.deepEqual(await readChecklist(one), state);
  assert.deepEqual(await readChecklist(two), emptyChecklist(), 'another account sees none of it');
  await forgetTrialViews(null, 'checklist');
  assert.deepEqual(await readChecklist(one), state, 'switching off forgets views, never what was typed');
  assert.notEqual(await one.get(CHECKLIST_KEY), null);
  assert.deepEqual(TRIAL_VIEWS.checklist(), []);
  assert.match(switchOffNoteFor('checklist'), /keeps your list/);
});

test('the Trial is in the hub with a sentence, reads through the gate and sends nothing', () => {
  const trial = TRIALS.find((entry) => entry.id === 'checklist');
  assert.ok(trial);
  assert.equal(trial.screen, 'more-trial-checklist');
  assert.ok(trial.sentence.endsWith('.'));
  const source = readFileSync(new URL('../src/features/trials/screens/ChecklistTrialScreen.tsx', import.meta.url), 'utf8');
  assert.match(source, /useTrialGate\('checklist'/);
  assert.match(source, /askForDays\(store, \[yesterday, today\], gate\)/, 'it asks the nutrition store for food only while on');
  assert.doesNotMatch(source, /\.post\(|\.put\(|fetch\(/);
  assert.match(source, /kept on this phone|CHECKLIST_LOCAL_NOTE/);
});
