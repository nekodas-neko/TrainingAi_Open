import assert from 'node:assert/strict';
import { afterEach, after, beforeEach, mock, test } from 'node:test';
import { daysBetweenDateStrs, todayInTz } from '@trainingai/shared/date-utils';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { damagedKey, isDamagedValue } from '../src/features/trials/data/damaged.ts';
import {
  NOTE_MAX_CHARS,
  TRAINER_NOTES_KEY,
  parseNotes,
  pruneNotes,
  readNotes,
  reviewLine,
  withPersonNote,
} from '../src/features/trials/data/trainer-notes.ts';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { switchOffNoteFor } from '../src/features/trials/data/trial-switch.ts';
import { trialsAccountKey } from '../src/features/trials/data/trial-state.ts';
import { pruneTrainerStores } from '../src/features/trials/data/trainer-stores.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control, phone, reads, userId, gateNow, useLocalStorage, useLocalStorage as phoneStorage } from './fixtures/trials-trainer-stubs.ts';
import { sqliteFixture } from './storage-fixture.ts';

// Stored entries are keyed by the relationship's id; the fixtures give each person a relationship id equal to the id used here.
const A = '00000000-0000-4000-8000-000000000002';
const B = '00000000-0000-4000-8000-000000000003';
const C = '00000000-0000-4000-8000-000000000004';

// Local midday of the fixture day, Sydney: the clock is held for every test (#4855).
const NOW = Date.UTC(2026, 11, 17, 2, 0, 0);
beforeEach(() => mock.timers.enable({ apis: ['Date'], now: NOW }));
afterEach(() => mock.timers.reset());

test('parseNotes drops one damaged person alone, keeps the others, and holds no blank entry', () => {
  const raw = JSON.stringify({
    [A]: { note: 'Left off at week 3', reviewOn: '2027-02-03' },
    [B]: { note: 7, reviewOn: 'soon' },
    [C]: { note: '   ', reviewOn: null },
    'not-an-id': { note: 'x', reviewOn: null },
  });
  const state = parseNotes(raw);
  assert.deepEqual(Object.keys(state), [A], 'a person whose entry cannot be read is dropped alone');
  assert.deepEqual(state[A], { note: 'Left off at week 3', reviewOn: '2027-02-03' });
  assert.equal(state[C], undefined);
  assert.equal(parseNotes('{{').constructor, Object);
});

test('withPersonNote changes one person, caps the note, and removes an entry left with neither', () => {
  let state = withPersonNote({}, A, { note: 'x'.repeat(NOTE_MAX_CHARS + 50), reviewOn: '2027-02-03' });
  assert.equal(state[A]!.note.length, NOTE_MAX_CHARS);
  state = withPersonNote(state, B, { note: 'Shoulder program next' });
  state = withPersonNote(state, A, { note: '', reviewOn: null });
  assert.deepEqual(Object.keys(state), [B]);
});

test('(a) a person who is no longer accepted loses their note; nobody gone keeps the same object', () => {
  const state = { [A]: { note: 'a', reviewOn: null }, [B]: { note: 'b', reviewOn: '2027-01-05' } };
  assert.equal(pruneNotes(state, new Set([A, B])), state);
  assert.deepEqual(pruneNotes(state, new Set([A])), { [A]: { note: 'a', reviewOn: null } });
  assert.deepEqual(pruneNotes(state, new Set()), {});
});

test('(b) a damaged stored value throws, is copied, and is never written over', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const scoped = (await createLocalStorage(db.database)).account('https://example.com', 'one');
  await scoped.set(TRAINER_NOTES_KEY, '{"00000000-0000-4000-8000-000000000002": {"note": "half');
  await assert.rejects(readNotes(scoped), (error) => isDamagedValue(error));
  assert.equal(await scoped.get(TRAINER_NOTES_KEY), '{"00000000-0000-4000-8000-000000000002": {"note": "half', 'the key is as it was');
  assert.ok((await scoped.get(damagedKey(TRAINER_NOTES_KEY)))?.includes('half'), 'a copy was kept');
});

test('(c) the review date counts days by local date across a clock change', () => {
  // Sydney moved its clocks on 2026-10-04 (23 hours long); New York on 2026-11-01 (25 hours long).
  assert.equal(daysBetweenDateStrs('2026-10-03', '2026-10-05'), 2);
  assert.equal(daysBetweenDateStrs('2026-10-31', '2026-11-02'), 2);
  assert.equal(reviewLine('2026-12-29', '2026-12-17'), 'Review on 29 Dec, in 12 days');
  assert.equal(reviewLine('2026-10-05', '2026-10-03'), 'Review on 5 Oct, in 2 days');
  assert.equal(reviewLine('2026-12-17', '2026-12-17'), 'Review on 17 Dec, today');
  assert.equal(reviewLine('2026-12-16', '2026-12-17'), 'Review was on 16 Dec, yesterday');
  assert.equal(reviewLine('2026-12-10', '2026-12-17'), 'Review was on 10 Dec, 7 days ago');
  assert.doesNotMatch(reviewLine('2026-12-10', '2026-12-17'), /overdue/i);
  // "today" for the held clock is a local date, not a UTC slice.
  assert.equal(todayInTz('Australia/Sydney'), '2026-12-17');
});

test('the Trial keeps what was typed when switched off, and says so', () => {
  assert.match(switchOffNoteFor('trainee-notes'), /^Turning this off keeps your notes/);
  assert.deepEqual(TRIAL_VIEWS['trainee-notes']().map((view) => view.path), ['/api/trainer/relationships']);
});

// ---- rendered ----
const stubs = here('./trials-trainer-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const UI = '../../../shared/ui';
const dom = await loadDom([
  { from: src('data/useTrialStored.ts'), to: stubs, specifiers: ['../../../core/storage/StorageProvider', '../../account/AccountProvider'] },
  {
    from: src('screens/TraineeNotesTrialScreen.tsx'),
    to: stubs,
    specifiers: [UI, '../../../shared/theme/ThemeProvider', '../../workouts/WorkoutProvider', '../data/useTrials', '../data/useTrialResource', '../components/TrialOff', '../components/SaveFailedNote'],
  },
  { from: src('components/StoredFailedCard.tsx'), to: stubs, specifiers: [UI] },
  { from: src('components/StartAgain.tsx'), to: stubs, specifiers: [UI] },
]);
const { TraineeNotesTrialScreen } = await import('../src/features/trials/screens/TraineeNotesTrialScreen.tsx');
const { clearHeldTrialStored } = await import('../src/features/trials/data/useTrialStored.ts');

const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const settle = () => dom.act(async () => dom.wait(20));
let mounts = 0;
const mount = async () => {
  await dom.act(async () => dom.root.render(dom.h(TraineeNotesTrialScreen, { key: (mounts += 1), onBack: () => {} })));
  await settle();
};
const pressLabelled = async (label: string) => {
  const button = doc().querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
  await dom.act(async () => {
    button.click();
    await dom.wait(0);
  });
};
const type = async (label: string, value: string) => {
  const input = doc().querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
  await dom.act(async () => {
    Object.getOwnPropertyDescriptor((globalThis as any).window.HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new (globalThis as any).window.Event('input', { bubbles: true }));
  });
};
const person = (id: string, name: string, over: Record<string, unknown> = {}) => ({
  id,
  trainerId: 'user-1',
  traineeId: id,
  status: 'accepted',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  otherUser: { id, displayName: name, name: null, avatar: null },
  ...over,
});
const listOf = (...rows: unknown[]) => reads.set('/api/trainer/relationships', { data: { asTrainer: rows, asTrainee: [] } });

beforeEach(() => {
  phone.clear();
  reads.clear();
  control.down = false;
  control.sets = 0;
  control.removes = 0;
  gateNow.current = 'on';
  userId.current = 'user-1';
  clearHeldTrialStored();
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('several people: one card each, the saved review line shown, and saving writes only the notes key', async () => {
  phone.set(TRAINER_NOTES_KEY, JSON.stringify({ [A]: { note: 'Left off at week 3', reviewOn: '2026-12-29' } }));
  listOf(person(A, 'Aroha Test'), person(B, 'Sam Test'));
  await mount();
  assert.match(text(), /Aroha Test/);
  assert.match(text(), /Sam Test/);
  assert.match(text(), /Review on 29 Dec, in 12 days/);
  assert.ok(text().includes('Your notes are kept on this phone only'));
  assert.match(text(), /lost if the app is reinstalled/);
  assert.doesNotMatch(text(), /overdue/i);
  await type('Note on Sam Test', 'Knee is fine now');
  await pressLabelled('Save note on Sam Test');
  await settle();
  assert.equal(control.sets, 1);
  assert.deepEqual(JSON.parse(phone.get(TRAINER_NOTES_KEY)!)[B], { note: 'Knee is fine now', reviewOn: null });
  assert.equal(JSON.parse(phone.get(TRAINER_NOTES_KEY)!)[A].note, 'Left off at week 3');
});

test('one person: the card is there; nobody: the plain empty page', async () => {
  listOf(person(A, 'Aroha Test'));
  await mount();
  assert.match(text(), /Aroha Test/);
  clearHeldTrialStored();
  listOf();
  await mount();
  assert.match(text(), /not training anyone yet/);
});

test('(a) a relationship no longer listed: its note is not shown, and a read never deletes it (#4891)', async () => {
  phone.set(TRAINER_NOTES_KEY, JSON.stringify({ [A]: { note: 'Left off at week 3', reviewOn: null }, [B]: { note: 'Gone note', reviewOn: null } }));
  listOf(person(A, 'Aroha Test'), person(B, 'Sam Test', { status: 'revoked' }));
  await mount();
  assert.doesNotMatch(text(), /Gone note|Sam Test/);
  assert.deepEqual(Object.keys(JSON.parse(phone.get(TRAINER_NOTES_KEY)!)), [A, B]);
  assert.equal(control.sets, 0, 'a list that may be saved or partial is not proof a relationship ended');
});

test('the same person accepted again is a new relationship: their old note does not come back', async () => {
  const OLD = '10000000-0000-4000-8000-0000000000aa';
  phone.set(TRAINER_NOTES_KEY, JSON.stringify({ [OLD]: { note: 'Old note from before', reviewOn: null } }));
  listOf(person(A, 'Aroha Test'));
  await mount();
  assert.doesNotMatch(text(), /Old note from before/);
  assert.equal(doc().querySelector<HTMLInputElement>('input[aria-label="Note on Aroha Test"]')!.value, '');
  assert.deepEqual(Object.keys(JSON.parse(phone.get(TRAINER_NOTES_KEY)!)), [OLD], 'kept, never shown under the new relationship');
});

test('a person whose list has not been read yet loses nothing', async () => {
  phone.set(TRAINER_NOTES_KEY, JSON.stringify({ [A]: { note: 'Keep me', reviewOn: null } }));
  reads.set('/api/trainer/relationships', { error: 'down' });
  await mount();
  assert.equal(control.sets, 0);
  assert.ok(phone.get(TRAINER_NOTES_KEY)!.includes('Keep me'));
});

test('(b) a damaged stored value shows the failed-read card and writes nothing over it', async () => {
  phone.set(TRAINER_NOTES_KEY, '{"half');
  listOf(person(A, 'Aroha Test'));
  await mount();
  assert.match(text(), /Couldn’t read what you saved/);
  assert.equal(phone.get(TRAINER_NOTES_KEY), '{"half', 'the damaged value is untouched');
  assert.ok(phone.get(damagedKey(TRAINER_NOTES_KEY))?.includes('half'), 'a copy was kept beside it');
});

test('a failed read of storage shows the same card, with Retry that recovers', async () => {
  phone.set(TRAINER_NOTES_KEY, JSON.stringify({ [A]: { note: 'Saved words', reviewOn: null } }));
  listOf(person(A, 'Aroha Test'));
  control.down = true;
  await mount();
  assert.match(text(), /Couldn’t read what you saved/);
  control.down = false;
  await dom.click('Retry');
  await settle();
  assert.doesNotMatch(text(), /Couldn’t read what you saved/);
  assert.match(text(), /Aroha Test/);
});

test('TalkBack gets one stop per person, with the name, the note and the review day', async () => {
  phone.set(TRAINER_NOTES_KEY, JSON.stringify({ [A]: { note: 'Left off at week 3', reviewOn: '2026-12-29' } }));
  listOf(person(A, 'Aroha Test'), person(B, 'Sam Test'));
  await mount();
  const stops = [...doc().querySelectorAll('[data-stop]')].map((node) => node.getAttribute('aria-label'));
  assert.deepEqual(stops, ['Aroha Test. Note: Left off at week 3. Review on 29 Dec, in 12 days', 'Sam Test. No note yet. No review day']);
});

test('“Delete my notes” asks first and then removes every note', async () => {
  phone.set(TRAINER_NOTES_KEY, JSON.stringify({ [A]: { note: 'Left off at week 3', reviewOn: null } }));
  listOf(person(A, 'Aroha Test'));
  await mount();
  await dom.click('Delete my notes');
  assert.equal(JSON.parse(phone.get(TRAINER_NOTES_KEY)!)[A].note, 'Left off at week 3', 'asking changes nothing');
  await dom.click('Delete my notes');
  await settle();
  assert.equal(phone.has(TRAINER_NOTES_KEY), false, 'the emptied value is removed, not written over');
});

test('a save that fails says so with the shared note', async () => {
  listOf(person(A, 'Aroha Test'));
  await mount();
  await type('Note on Aroha Test', 'Words');
  // Storage refuses the write.
  const original = phone.set.bind(phone);
  phone.set = () => {
    throw new Error('disk full');
  };
  await pressLabelled('Save note on Aroha Test');
  await settle();
  phone.set = original;
  assert.match(text(), /SAVE FAILED/);
});

test('a note removed while the page is open leaves its card, and the next save does not put it back (#4943)', async () => {
  phone.set(TRAINER_NOTES_KEY, JSON.stringify({ [A]: { note: 'Old note from before', reviewOn: null }, [B]: { note: 'Shoulder next', reviewOn: null } }));
  listOf(person(A, 'Aroha Test'), person(B, 'Sam Test'));
  await mount();
  // Accepted again under the same id: the person stays listed while their old note is taken away.
  await dom.act(async () => pruneTrainerStores(useLocalStorage().account() as never, trialsAccountKey('https://example.test', 'user-a'), (id) => id !== A));
  await settle();
  assert.equal(doc().querySelector<HTMLInputElement>('input[aria-label="Note on Aroha Test"]')!.value, '');
  await type('Note on Sam Test', 'Knee is fine now');
  await pressLabelled('Save note on Sam Test');
  await settle();
  assert.deepEqual(Object.keys(JSON.parse(phone.get(TRAINER_NOTES_KEY)!)), [B]);
});

// A prune runs while the page is open (the relationships read asks the server): its write is held here, and saves land meanwhile.
function gatedPrune(gone: string) {
  let release!: () => void;
  const gate = new Promise<void>((done) => (release = done));
  const account = phoneStorage().account() as any;
  const slow = { ...account, set: async (key: string, value: string) => (await gate, account.set(key, value)) };
  const done = pruneTrainerStores(slow, trialsAccountKey('https://example.test', 'user-a'), (id) => id !== gone);
  return { finish: () => dom.act(async () => (release(), await done, await dom.wait(20))) };
}
const seedBoth = async () => {
  phone.set(TRAINER_NOTES_KEY, JSON.stringify({ [A]: { note: 'Old note from before', reviewOn: null }, [B]: { note: 'before', reviewOn: null } }));
  listOf(person(A, 'Aroha Test'), person(B, 'Sam Test'));
  await mount();
};

test('a save landing while a prune is writing is kept, and one for the ended person is not written back (#4943)', async () => {
  await seedBoth();
  const prune = gatedPrune(A);
  await settle();
  await type('Note on Sam Test', 'Knee is fine now');
  await pressLabelled('Save note on Sam Test');
  await type('Note on Aroha Test', 'Typed as it ended');
  await pressLabelled('Save note on Aroha Test');
  await settle();
  await prune.finish();
  assert.deepEqual(JSON.parse(phone.get(TRAINER_NOTES_KEY)!), { [B]: { note: 'Knee is fine now', reviewOn: null } });
  assert.equal(doc().querySelector<HTMLInputElement>('input[aria-label="Note on Sam Test"]')!.value, 'Knee is fine now');
});

test('“Delete my notes” pressed while a prune is writing stays deleted (#4943)', async () => {
  await seedBoth();
  const prune = gatedPrune(A);
  await settle();
  await dom.click('Delete my notes');
  await dom.click('Delete my notes');
  await settle();
  await prune.finish();
  assert.equal(phone.has(TRAINER_NOTES_KEY), false);
});
