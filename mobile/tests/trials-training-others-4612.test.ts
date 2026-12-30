import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
import { ApiError } from '../src/features/account/api/client.ts';
import { TRIAL_JOINS, joinedScreen, trialById } from '../src/features/trials/registry.ts';
import { TRIAL_VIEWS, forgetTrialViews } from '../src/features/trials/data/trial-resources.ts';
import { switchOffNoteFor } from '../src/features/trials/data/trial-switch.ts';
import { assignBodyFor } from '../src/features/programs/send/assign-program.ts';
import { SENT_RECORD_KEY } from '../src/features/trials/data/sent-record.ts';
import { TRAINER_NOTES_KEY } from '../src/features/trials/data/trainer-notes.ts';
import { sendCheck } from '../src/features/programs/send/send-check.ts';
import { traineeListRow } from '../src/features/trials/data/training-others.ts';
import { unreadableTraineesLine } from '../src/features/trials/data/programs-sent.ts';
import { pruneTrainerStores } from '../src/features/trials/data/trainer-stores.ts';
import { carriedRecord, trialsAccountKey } from '../src/features/trials/data/trial-state.ts';
import { programSpec, type SavedProgram } from '../src/features/workouts/data/models.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { answer, asked, control, gateNow, gateQuiet, loaded, page, phone, reads, refreshed, useLocalStorage as phoneStorage, userId, writes } from './fixtures/trials-trainer-stubs.ts';

// #4612: seven trainer Trials are one screen, Training others. Made-up people throughout.
const stubs = here('./trials-trainer-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const UI = '../../../shared/ui';
const THEME = '../../../shared/theme/ThemeProvider';
const STORAGE = ['../../../core/storage/StorageProvider', '../../account/AccountProvider'];
const dom = await loadDom([
  {
    from: src('screens/TrainingOthersTrialScreen.tsx'),
    to: stubs,
    specifiers: [UI, THEME, '../../workouts/data/useWorkoutAction', '../../workouts/WorkoutProvider', '../components/InlineRetry', '../components/SaveFailedNote', '../data/useTrials', '../data/useTrialResource'],
  },
  { from: src('components/TraineeReader.tsx'), to: stubs, specifiers: ['../data/useTrialResource'] },
  { from: src('components/PersonNoteCard.tsx'), to: stubs, specifiers: [UI] },
  { from: src('components/SentSinceCard.tsx'), to: stubs, specifiers: [UI, THEME, './InlineRetry'] },
  { from: src('components/SendProgram.tsx'), to: stubs, specifiers: [UI, THEME] },
  { from: here('../../src/features/programs/send/SendParts.tsx'), to: stubs, specifiers: [UI, THEME] },
  { from: src('components/TrainerPeople.tsx'), to: stubs, specifiers: [UI, THEME] },
  { from: src('components/TrainerReceived.tsx'), to: stubs, specifiers: [UI, '../../../shared/ui/undo/UndoProvider', '../../workouts/data/WorkoutDataProvider', './InlineRetry'] },
  { from: src('components/JoinedPage.tsx'), to: stubs, specifiers: [UI, THEME, './TrialOff'] },
  { from: src('components/Part.tsx'), to: stubs, specifiers: [UI, THEME] },
  { from: src('components/FigureRow.tsx'), to: stubs, specifiers: [UI] },
  { from: src('components/ReadFailedCard.tsx'), to: stubs, specifiers: [UI] },
  { from: src('components/StoredFailedCard.tsx'), to: stubs, specifiers: [UI] },
  { from: src('components/StartAgain.tsx'), to: stubs, specifiers: [UI] },
  { from: src('data/useTrialStored.ts'), to: stubs, specifiers: STORAGE },
  { from: src('data/useSentRecorder.ts'), to: stubs, specifiers: [...STORAGE, './useTrials'] },
]);
const { TrainingOthersTrialScreen } = await import('../src/features/trials/screens/TrainingOthersTrialScreen.tsx');
const { clearHeldTrialStored } = await import('../src/features/trials/data/useTrialStored.ts');

const ME = 'user-1';
const T = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const R = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const pid = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const RELATIONSHIPS = '/api/trainer/relationships';
const PROGRAMS = '/api/workout-templates';
const ASSIGNED = '/api/trainer/assigned-to-me';
const sentPath = (n: number) => `/api/trainer/trainees/${T(n)}/programs`;

const person = (n: number, name: string, over: Record<string, unknown> = {}) => ({
  id: R(n),
  trainerId: ME,
  traineeId: T(n),
  status: 'accepted',
  createdAt: `2026-11-0${n}T02:00:00.000Z`,
  updatedAt: '2026-11-10T02:00:00.000Z',
  otherUser: { id: T(n), displayName: name, name: null, avatar: null },
  ...over,
});
function program(name = 'Test Base', n = 1, exercises = ['Squat']): SavedProgram {
  return programSpec.schema.parse({
    programs: [
      {
        id: pid(n),
        userId: ME,
        name,
        isActive: false,
        sessions: [{ id: pid(n * 100 + 10), programId: pid(n), name: 'Day A', position: 0, exercises: exercises.map((exerciseName, position) => ({ id: pid(n * 100 + 20 + position), sessionId: pid(n * 100 + 10), exerciseName, position })) }],
      },
    ],
  }).programs[0]!;
}
const theirs = (name: string, isActive = true, day = 11) => ({ assignmentId: `a-${name}`, programId: pid(90), name, isActive, sessionCount: 3, assignedAt: `2026-12-${day}T02:00:00.000Z` });
const read = (path: string, data: unknown) => reads.set(path, { data });
const full = () => {
  read(RELATIONSHIPS, { asTrainer: [person(2, 'Aroha Test'), person(3, 'Kit Test', { status: 'pending' })], asTrainee: [] });
  read(PROGRAMS, { programs: [program()] });
  read(ASSIGNED, { assignments: [] });
  read(sentPath(2), { programs: [theirs('Test Base')] });
};

const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const buttons = () => [...doc().querySelectorAll('button')];
const named = (name: string) => buttons().find((b) => b.getAttribute('aria-label') === name || b.textContent === name);
const rowFor = (name: string) => buttons().find((b) => b.getAttribute('aria-label')?.startsWith(`${name}.`))!;
const settle = () => dom.act(async () => dom.wait(20));
const click = async (node: Element | string) => {
  const target = typeof node === 'string' ? named(node) : node;
  assert.ok(target, `a button named ${String(node)}`);
  await dom.act(async () => void (target as HTMLElement).click());
  await settle();
};
const type = async (label: string, value: string) => {
  const input = doc().querySelector(`input[aria-label="${label}"]`) as HTMLInputElement;
  assert.ok(input, label);
  const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!;
  await dom.act(async () => {
    set.call(input, value);
    input.dispatchEvent(new (globalThis as any).window.Event('input', { bubbles: true }));
  });
};
const typed = (label: string) => (doc().querySelector(`input[aria-label="${label}"]`) as HTMLInputElement).value;
let mounts = 0;
const mount = async () => {
  await dom.act(async () => dom.root.render(dom.h(TrainingOthersTrialScreen, { key: (mounts += 1), onBack: () => {}, openPrograms: () => void opened.push('programs') })));
  await settle();
};
const opened: string[] = [];
const back = () => dom.act(async () => page.back!());

beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 17, 2, 0, 0) });
  phone.clear();
  reads.clear();
  asked.length = 0;
  loaded.length = 0;
  refreshed.length = 0;
  writes.length = 0;
  opened.length = 0;
  control.down = false;
  control.sets = 0;
  control.failSets = false;
  gateNow.current = 'on';
  gateQuiet.current = 'on';
  userId.current = ME;
  page.switchRetries = 0;
  answer.current = () => Promise.resolve({ ok: true, assignmentId: 'a-1' });
  clearHeldTrialStored();
});
afterEach(async () => {
  await dom.act(async () => dom.root.render(null));
  mock.timers.reset();
});
after(async () => dom.act(async () => dom.root.render(null)));

test('the hub lists it once in place of the seven, the old names open it, and a switch that was on stays on', async () => {
  const join = TRIAL_JOINS.find((entry) => entry.into === 'people-training')!;
  assert.equal(join.from.length, 7);
  assert.equal(trialById('people-training')?.name, 'Training others');
  for (const old of join.from) {
    assert.equal(trialById(old.id), null, old.id);
    assert.equal(joinedScreen(old.screen), 'more-trial-trainer');
    assert.equal(carriedRecord({ [old.id]: { on: true } }, join)?.on, true, old.id);
    assert.notEqual(carriedRecord({ [old.id]: { on: false } }, join)?.on, true, old.id);
  }
  assert.deepEqual(TRIAL_VIEWS['people-training'](), [{ path: RELATIONSHIPS }, { path: ASSIGNED }]);
  const forgotten: unknown[] = [];
  await forgetTrialViews({ forgetViews: async (views) => void forgotten.push(...views) }, 'people-training', []);
  assert.equal(forgotten.length, 2);
  assert.match(switchOffNoteFor('people-training'), /keeps your notes and the programs it kept/);
});

test('a row says where their program stands, and says nothing is missing until the read answered', () => {
  const row = person(2, 'Aroha Test') as never;
  const at = (programs: unknown[] | null, state: 'read' | 'reading' | 'failed') => traineeListRow(row, programs as never, state, 'UTC', '2026-12-17');
  assert.deepEqual([at([theirs('Test Base')], 'read').line, at([theirs('Test Base')], 'read').status], ['Test Base, sent 6 days ago', 'Program on']);
  assert.equal(at([theirs('Test Base', false)], 'read').status, 'Program off');
  assert.equal(at([], 'read').status, 'Not started');
  assert.deepEqual([at(null, 'reading').status, at(null, 'failed').status], [null, null]);
  assert.equal(traineeListRow(person(3, 'x', { status: 'pending', otherUser: { id: T(3), displayName: null, name: null, avatar: null } }) as never, null, 'read', 'UTC', '2026-12-17').name, 'Someone you asked');
  assert.equal(traineeListRow(person(2, 'Aroha Test', { status: 'revoked' }) as never, null, 'read', 'UTC', '2026-12-17').status, 'Ended');
});

test('everyone you train is in one list; a person opens to their programs, your note and what changed', async () => {
  full();
  await mount();
  assert.equal(rowFor('Aroha Test').getAttribute('aria-label'), 'Aroha Test. Test Base, sent 6 days ago. Program on.');
  assert.match(rowFor('Kit Test').getAttribute('aria-label')!, /Not started/);
  assert.equal(doc().querySelector('input[aria-label="Note on Aroha Test"]'), null);
  await click(rowFor('Aroha Test'));
  assert.match(text(), /Last sent 6 days ago\./);
  assert.match(text(), /Test Base, 3 sessions, sent 6 days ago, on\./);
  assert.match(text(), /Your note/);
  assert.match(text(), /Changed since you sent it/);
  assert.deepEqual([...new Set(asked.map((a) => a.path))].sort(), [ASSIGNED, PROGRAMS, RELATIONSHIPS, sentPath(2)].sort(), 'nothing about how they train, and nothing for the one not accepted');
  await back();
  await settle();
  assert.equal(doc().querySelector('input[aria-label="Note on Aroha Test"]'), null);
});

test('a note keeps its key and shape, and what is typed survives closing the person', async () => {
  full();
  phone.set(TRAINER_NOTES_KEY, JSON.stringify({ [R(2)]: { note: 'Left off at week 2', reviewOn: '2026-12-20' } }));
  await mount();
  await click(rowFor('Aroha Test'));
  assert.equal(typed('Note on Aroha Test'), 'Left off at week 2');
  await type('Note on Aroha Test', 'Week 3 next');
  await click(rowFor('Aroha Test'));
  await click(rowFor('Aroha Test'));
  assert.equal(typed('Note on Aroha Test'), 'Week 3 next');
  await click('Save note on Aroha Test');
  assert.deepEqual(JSON.parse(phone.get(TRAINER_NOTES_KEY)!), { [R(2)]: { note: 'Week 3 next', reviewOn: '2026-12-20' } });
  await click('Clear note on Aroha Test');
  assert.equal(phone.get(TRAINER_NOTES_KEY), undefined);
});

test('a note that could not be saved says so and keeps what was typed', async () => {
  full();
  await mount();
  await click(rowFor('Aroha Test'));
  await type('Note on Aroha Test', 'Keep me');
  control.failSets = true;
  await click('Save note on Aroha Test');
  assert.match(text(), /SAVE FAILED/);
  assert.equal(typed('Note on Aroha Test'), 'Keep me');
});

test('the send shows what changes before anything goes, to several people, with each result by name; Retry sends only to the failed', async () => {
  full();
  read(RELATIONSHIPS, { asTrainer: [person(2, 'Aroha Test'), person(4, 'Sam Test')], asTrainee: [] });
  read(sentPath(4), { programs: [] });
  let calls = 0;
  answer.current = async (path) => {
    calls += 1;
    if (path.includes(T(4)) && calls <= 2) throw new ApiError(400, 'styleId is wrong');
    return { ok: true, assignmentId: 'a-1' };
  };
  await mount();
  await click('Send a program');
  await click('Choose Test Base');
  for (const line of sendCheck(program()).lines) assert.ok(text().includes(line), line);
  assert.equal(writes.length, 0, 'nothing is sent from the review');
  await click('Aroha Test');
  await click('Sam Test');
  await click('Send to 2 people');
  assert.equal(writes.length, 2);
  assert.match(text(), /Sent/);
  assert.match(text(), /couldn’t take this program|couldn’t be used/);
  assert.match(text(), /switched off/);
  await click('Retry 1 that failed');
  assert.equal(writes.length, 3);
  assert.ok(writes[2]!.path.includes(T(4)), 'only the one that failed');
  const kept = JSON.parse(phone.get(SENT_RECORD_KEY)!);
  assert.deepEqual(Object.keys(kept).sort(), [R(2), R(4)].sort(), 'what I sent keeps its key');
  assert.deepEqual(kept[R(2)][0].body, assignBodyFor(program()));
});

test('closing the send while it runs and opening it again never sends twice, and an unanswered send stays locked', async () => {
  full();
  // She does not have this one yet, or her own button would have nothing to send (#5083).
  read(sentPath(2), { programs: [] });
  let release = () => {};
  answer.current = () => new Promise((_, reject) => (release = () => reject(new TypeError('network down'))));
  await mount();
  await click(rowFor('Aroha Test'));
  await click('Send Aroha Test a program');
  await click('Choose Test Base');
  await click('Send to 1 person');
  await back();
  await settle();
  assert.match(text(), /Sending your program…/);
  await click('Send a program');
  assert.equal(writes.length, 1);
  refreshed.length = 0;
  await dom.act(async () => release());
  await settle();
  assert.match(text(), /No answer: check before sending again/);
  assert.ok(refreshed.includes(sentPath(2)), 'what they have is read again');
  assert.equal((named('Aroha Test') as HTMLButtonElement).disabled, true);
  assert.equal((named('Send') as HTMLButtonElement).disabled, true);
  assert.equal(writes.length, 1);
  assert.equal(phone.get(SENT_RECORD_KEY), undefined, 'an unanswered send is not kept');
});

test('with nobody to train, a program can still be checked before sending, and no one is offered', async () => {
  full();
  read(RELATIONSHIPS, { asTrainer: [], asTrainee: [] });
  await mount();
  assert.match(text(), /You are not training anyone and no request is waiting on you\./);
  await click('Send a program');
  await click('Choose Test Base');
  assert.match(text(), /arrives switched off/);
  assert.match(text(), /nobody to send it to/);
});

test('your programs are offered only once both lists are read, never one a trainer sent you; none says where to make one', async () => {
  full();
  reads.set(ASSIGNED, { error: 'down' });
  await mount();
  await click('Send a program');
  assert.match(text(), /Couldn’t load your programs/);
  assert.equal(named('Choose Test Base'), undefined);
  refreshed.length = 0;
  await click('Retry');
  assert.deepEqual([...refreshed].sort(), [ASSIGNED, ASSIGNED, PROGRAMS].sort());

  full();
  read(ASSIGNED, { assignments: [{ assignmentId: 'z', programId: pid(1), name: 'Test Base', isActive: false, assignedAt: '2026-12-01T00:00:00.000Z', trainer: { id: 't', displayName: 'Coach Test', name: null, avatar: null } }] });
  await mount();
  await click('Send a program');
  assert.equal(named('Choose Test Base'), undefined);
  await click('Open Programs');
  assert.deepEqual(opened, ['programs']);
});

test('a program a friend sent you is never offered to send on (#4877)', async () => {
  full();
  read(ASSIGNED, {
    assignments: [],
    fromFriends: [{ assignmentId: 'f', programId: pid(1), name: 'Test Base', isActive: false, assignedAt: '2026-12-01T02:00:00.000Z', sender: { id: null, displayName: null, name: null, avatar: null } }],
  });
  await mount();
  await click('Send a program');
  assert.match(text(), /Pick a program/);
  assert.ok(!named('Choose Test Base'));
});

test('a saved friends’ list that could not be read again offers nothing (#4877)', async () => {
  full();
  reads.set(ASSIGNED, { data: { assignments: [], fromFriends: [] }, error: 'down' });
  await mount();
  await click('Send a program');
  assert.ok(!named('Choose Test Base'));
});

test('a program a friend sent while the list was up is not sent on (#4877)', async () => {
  full();
  await mount();
  await click('Send a program');
  await click('Choose Test Base');
  await click('Aroha Test');
  // It arrives now; the screen has not read it yet.
  read(ASSIGNED, {
    assignments: [],
    fromFriends: [{ assignmentId: 'f', programId: pid(1), name: 'Test Base', isActive: false, assignedAt: '2026-12-17T01:00:00.000Z', sender: { id: null, displayName: null, name: null, avatar: null } }],
  });
  await click('Send to 1 person');
  assert.deepEqual(writes, []);
  assert.match(text(), /That program was sent to you/);
});

test('the list still loading or failed is never "nobody", and its Retry reads it again', async () => {
  reads.set(RELATIONSHIPS, { loading: true });
  await mount();
  assert.ok(doc().querySelector('[data-ui=Skeleton]'));
  assert.doesNotMatch(text(), /not training anyone|Nobody yet/);
  reads.set(RELATIONSHIPS, { error: 'down' });
  await mount();
  assert.match(text(), /Couldn’t load your trainers and trainees/);
  assert.doesNotMatch(text(), /not training anyone|Nobody yet/);
  await click('Retry');
  assert.ok(refreshed.includes(RELATIONSHIPS));
});

test('one person’s failed read leaves the others, gives no status, and its Retry reads that one alone', async () => {
  full();
  read(RELATIONSHIPS, { asTrainer: [person(2, 'Aroha Test'), person(4, 'Sam Test')], asTrainee: [] });
  reads.set(sentPath(4), { error: 'down' });
  await mount();
  assert.match(rowFor('Aroha Test').getAttribute('aria-label')!, /Program on/);
  assert.equal(rowFor('Sam Test').getAttribute('aria-label'), 'Sam Test. What you sent them could not be read.');
  refreshed.length = 0;
  await click('Retry Sam Test');
  assert.deepEqual(refreshed, [sentPath(4)]);
});

test('one pull reads the list, the programs and each person once', async () => {
  full();
  await mount();
  refreshed.length = 0;
  await dom.act(async () => page.pull!());
  assert.deepEqual([...refreshed].sort(), [ASSIGNED, RELATIONSHIPS, sentPath(2)].sort(), 'the two program lists go through the one refresh of both, and the friends’ one is asked too');
});

test('stopping and cancelling ask first, from the person', async () => {
  full();
  await mount();
  await click(rowFor('Kit Test'));
  await click('Cancel request to Kit Test');
  assert.match(text(), /will not be asked any more/);
  assert.equal(writes.length, 0);
  await click('Keep it');
  await click(rowFor('Aroha Test'));
  await click('Stop training Aroha Test');
  assert.match(text(), /Programs you already sent stay in their account/);
});

test('a request being typed is kept while a person is opened and while the send is open', async () => {
  full();
  await mount();
  await type('Email or friend code', 'ABC123');
  await click(rowFor('Aroha Test'));
  await click('Send a program');
  await back();
  await settle();
  assert.equal(typed('Email or friend code'), 'ABC123');
});

test('a request to train you says when it came', async () => {
  full();
  read(RELATIONSHIPS, { asTrainer: [], asTrainee: [person(5, 'Coach Test', { trainerId: T(5), traineeId: ME, status: 'pending', createdAt: '2026-12-14T02:00:00.000Z' })] });
  await mount();
  assert.match(text(), /Coach Test asked to train you 3 days ago\./);
  assert.ok(named('Accept Coach Test'));
});

test('off: nothing is shown or read, and your notes and kept programs can still be deleted, each after asking', async () => {
  full();
  phone.set(TRAINER_NOTES_KEY, JSON.stringify({ [R(2)]: { note: 'x', reviewOn: null } }));
  phone.set(SENT_RECORD_KEY, JSON.stringify({ [R(2)]: [{ at: '2026-12-01T00:00:00.000Z', programId: pid(1), body: assignBodyFor(program()) }] }));
  gateNow.current = 'off';
  await mount();
  assert.match(text(), /off/);
  assert.doesNotMatch(text(), /Aroha|Send a program/);
  assert.ok(asked.every((a) => a.gate === 'off'));
  assert.equal(page.pull, null);
  await click('Delete my notes');
  assert.ok(phone.get(TRAINER_NOTES_KEY), 'asked first');
  await click('Delete my notes');
  assert.equal(phone.get(TRAINER_NOTES_KEY), undefined);
  await click('Delete what I kept');
  await click('Delete what I kept');
  assert.equal(phone.get(SENT_RECORD_KEY), undefined);
});

test('switches that cannot be read show only the failed card, whose Retry reads them again', async () => {
  full();
  gateNow.current = 'failed';
  await mount();
  assert.match(text(), /Couldn’t load Training others/);
  assert.equal(named('Send a program'), undefined);
  assert.ok(asked.every((a) => a.gate === 'failed'));
  await click('Retry');
  assert.equal(page.switchRetries, 1);
  assert.deepEqual(refreshed, []);
});

// ── Protection carried over from the old Trainee notes and What I sent screens ────────────────────────────────

const noteBox = (name: string) => doc().querySelector<HTMLInputElement>(`input[aria-label="Note on ${name}"]`)!;
const two = () => {
  full();
  read(RELATIONSHIPS, { asTrainer: [person(2, 'Aroha Test'), person(4, 'Sam Test')], asTrainee: [] });
  read(sentPath(4), { programs: [] });
};
const entry = (at = '2026-12-01T02:00:00.000Z') => ({ at, programId: pid(1), body: assignBodyFor(program()) });
const prune = (gone: number, storage = phoneStorage().account() as any) =>
  pruneTrainerStores(storage, trialsAccountKey('https://example.test', 'user-a'), (id) => id !== R(gone));

test('on open the two program lists are read again, and not while off', async () => {
  full();
  await mount();
  assert.deepEqual([...loaded].sort(), [ASSIGNED, ASSIGNED, PROGRAMS].sort());
  loaded.length = 0;
  gateNow.current = 'off';
  await mount();
  assert.deepEqual(loaded, []);
});

test('a note for a relationship that is no longer listed, or an earlier one, is never shown and never deleted by a read (#4891)', async () => {
  two();
  read(RELATIONSHIPS, { asTrainer: [person(2, 'Aroha Test'), person(4, 'Sam Test', { status: 'revoked' })], asTrainee: [] });
  const kept = { [R(4)]: { note: 'Gone note', reviewOn: null }, [R(9)]: { note: 'Old note from before', reviewOn: null } };
  phone.set(TRAINER_NOTES_KEY, JSON.stringify(kept));
  await mount();
  await click(rowFor('Sam Test'));
  assert.doesNotMatch(text(), /Gone note/);
  await click(rowFor('Aroha Test'));
  assert.equal(noteBox('Aroha Test').value, '');
  assert.doesNotMatch(text(), /Old note from before/);
  assert.equal(control.sets, 0, 'a list that may be saved or partial is not proof a relationship ended');
  reads.set(RELATIONSHIPS, { error: 'down' });
  await mount();
  assert.equal(control.sets, 0);
  assert.deepEqual(JSON.parse(phone.get(TRAINER_NOTES_KEY)!), kept);
});

test('a damaged or unreadable note store says so, writes nothing over it, and Retry recovers', async () => {
  full();
  phone.set(TRAINER_NOTES_KEY, '{"half');
  await mount();
  await click(rowFor('Aroha Test'));
  assert.match(text(), /Couldn’t read your notes/);
  assert.equal(noteBox('Aroha Test'), null);
  assert.equal(phone.get(TRAINER_NOTES_KEY), '{"half');

  phone.set(TRAINER_NOTES_KEY, JSON.stringify({ [R(2)]: { note: 'Saved words', reviewOn: null } }));
  clearHeldTrialStored();
  control.down = true;
  await mount();
  await click(rowFor('Aroha Test'));
  assert.match(text(), /Couldn’t read your notes/);
  control.down = false;
  await click('Retry');
  assert.equal(noteBox('Aroha Test').value, 'Saved words');
});

test('a note removed while the person is open leaves its box, and the next save does not put it back (#4943)', async () => {
  two();
  phone.set(TRAINER_NOTES_KEY, JSON.stringify({ [R(2)]: { note: 'Old note from before', reviewOn: null }, [R(4)]: { note: 'before', reviewOn: null } }));
  await mount();
  await click(rowFor('Aroha Test'));
  await dom.act(async () => prune(2));
  await settle();
  assert.equal(noteBox('Aroha Test').value, '');
  await click(rowFor('Sam Test'));
  await type('Note on Sam Test', 'Knee is fine now');
  await click('Save note on Sam Test');
  assert.deepEqual(Object.keys(JSON.parse(phone.get(TRAINER_NOTES_KEY)!)), [R(4)]);
});

/** A prune whose write is held here, so saves and deletes land while it runs. */
function gatedPrune(gone: number) {
  let release!: () => void;
  const held = new Promise<void>((done) => (release = done));
  const account = phoneStorage().account() as any;
  const done = prune(gone, { ...account, set: async (key: string, value: string) => (await held, account.set(key, value)) });
  return { finish: () => dom.act(async () => (release(), await done, await dom.wait(20))) };
}
const seedNotes = async () => {
  two();
  phone.set(TRAINER_NOTES_KEY, JSON.stringify({ [R(2)]: { note: 'Old note from before', reviewOn: null }, [R(4)]: { note: 'before', reviewOn: null } }));
  await mount();
};

test('a save landing while a prune is writing is kept, and one for the ended person is not written back (#4943)', async () => {
  await seedNotes();
  const running = gatedPrune(2);
  await settle();
  await click(rowFor('Sam Test'));
  await type('Note on Sam Test', 'Knee is fine now');
  await click('Save note on Sam Test');
  await click(rowFor('Aroha Test'));
  await type('Note on Aroha Test', 'Typed as it ended');
  await click('Save note on Aroha Test');
  await running.finish();
  assert.deepEqual(JSON.parse(phone.get(TRAINER_NOTES_KEY)!), { [R(4)]: { note: 'Knee is fine now', reviewOn: null } });
});

test('“Delete my notes” pressed while a prune is writing stays deleted (#4943)', async () => {
  await seedNotes();
  const running = gatedPrune(2);
  await settle();
  await click('Delete my notes');
  await click('Delete my notes');
  await running.finish();
  assert.equal(phone.has(TRAINER_NOTES_KEY), false);
});

test('what changed since each send, and whether it is still listed, is said per send and only from reads that answered', async () => {
  two();
  phone.set(SENT_RECORD_KEY, JSON.stringify({ [R(2)]: [entry()], [R(4)]: [entry()] }));
  read(PROGRAMS, { programs: [program('Test Base', 1, ['Squat', 'Lunge'])] });
  await mount();
  await click(rowFor('Aroha Test'));
  assert.match(text(), /You sent Aroha Test Test Base on 1 Dec\./);
  assert.match(text(), /Since then in your version: 1 exercise added\./);
  assert.match(text(), /Still listed in Aroha Test’s account, switched on\./);
  await click(rowFor('Sam Test'));
  assert.match(text(), /No longer listed in Sam Test’s account\./);
  assert.doesNotMatch(text(), /You sent Aroha Test/);

  reads.set(sentPath(2), { error: 'down' });
  read(PROGRAMS, { programs: [] });
  await mount();
  await click(rowFor('Aroha Test'));
  assert.match(text(), /not in your programs any more, so there is nothing to compare/);
  assert.doesNotMatch(text(), /Still listed|No longer listed/);

  reads.set(PROGRAMS, { error: 'down' });
  await mount();
  await click(rowFor('Aroha Test'));
  assert.doesNotMatch(text(), /not in your programs any more|Since then/);
  refreshed.length = 0;
  assert.match(text(), /Your programs could not be loaded/);
  await click('Retry');
  assert.ok(refreshed.includes(PROGRAMS));
});

test('a damaged record of what was sent says so and is left alone', async () => {
  full();
  phone.set(SENT_RECORD_KEY, '{"half');
  await mount();
  await click(rowFor('Aroha Test'));
  assert.match(text(), /Couldn’t read what you sent/);
  assert.equal(phone.get(SENT_RECORD_KEY), '{"half');
});

test('a refused send is not kept', async () => {
  full();
  answer.current = async () => {
    throw new ApiError(409, undefined, undefined, undefined, true, 'A program with that name already exists');
  };
  await mount();
  await click('Send a program');
  await click('Choose Test Base');
  await click('Aroha Test');
  await click('Send to 1 person');
  assert.equal(writes.length, 1);
  assert.equal(phone.get(SENT_RECORD_KEY), undefined);
});

test('a trainee whose id cannot be used is said, gives no status, and is never "nobody"', async () => {
  full();
  read(RELATIONSHIPS, { asTrainer: [person(2, 'Aroha Test'), person(4, 'Sam Test', { traineeId: 'not-an-id' })], asTrainee: [] });
  await mount();
  assert.match(rowFor('Aroha Test').getAttribute('aria-label')!, /Program on/);
  assert.equal(rowFor('Sam Test').getAttribute('aria-label'), 'Sam Test. What you sent them could not be asked for.');
  assert.ok(text().includes(unreadableTraineesLine(1)));
});

// ── The review of the joined screen (#5098) ────────────────────────────────────────────────────────────────

const pressed = (name: string) => named(name)!.getAttribute('aria-pressed');
const twoPrograms = () => {
  two();
  read(PROGRAMS, { programs: [program(), program('Test Peak', 2)] });
};

test('“Send Sam Test a program” ticks Sam alone, whoever was ticked before', async () => {
  two();
  await mount();
  await click('Send a program');
  await click('Choose Test Base');
  await click('Aroha Test');
  await back();
  await settle();
  await click(rowFor('Sam Test'));
  await click('Send Sam Test a program');
  assert.equal(pressed('Aroha Test'), 'false');
  await click('Send to 1 person');
  assert.equal(writes.length, 1);
  assert.ok(writes[0]!.path.includes(T(4)), writes[0]!.path);
});

test('choosing a different program clears the ticks; choosing the same one again keeps them', async () => {
  twoPrograms();
  await mount();
  await click('Send a program');
  await click('Choose Test Base');
  await click('Aroha Test');
  await click('Back to your programs');
  await click('Choose Test Base');
  assert.equal(pressed('Aroha Test'), 'true');
  await click('Back to your programs');
  await click('Choose Test Peak');
  assert.equal(pressed('Aroha Test'), 'false');
  assert.equal((named('Send') as HTMLButtonElement).disabled, true);
});

test('a person’s own send keeps their tick through the first program chosen', async () => {
  twoPrograms();
  await mount();
  await click(rowFor('Sam Test'));
  await click('Send Sam Test a program');
  await click('Choose Test Peak');
  assert.equal(pressed('Sam Test'), 'true');
  assert.equal(pressed('Aroha Test'), 'false');
});

test('while a send runs, another person’s send changes no tick, and another program starts unticked', async () => {
  twoPrograms();
  let release = () => {};
  answer.current = () => new Promise((done) => (release = () => done({ ok: true, assignmentId: 'a-1' })));
  await mount();
  await click('Send a program');
  await click('Choose Test Base');
  await click('Aroha Test');
  await click('Send to 1 person');
  await back();
  await settle();
  await click(rowFor('Sam Test'));
  await click('Send Sam Test a program');
  assert.deepEqual([pressed('Aroha Test'), pressed('Sam Test')], ['true', 'false']);
  await click('Back to your programs');
  await click('Choose Test Peak');
  // #5083: the tick was made for the first program.
  assert.deepEqual([pressed('Aroha Test'), pressed('Sam Test')], ['false', 'false']);
  await dom.act(async () => release());
  await settle();
  assert.equal(writes.length, 1);
});

test('cancelling a request the server names nobody for still says who was asked', async () => {
  full();
  read(RELATIONSHIPS, { asTrainer: [person(3, 'x', { status: 'pending', otherUser: { id: T(3), displayName: null, name: null, avatar: null } })], asTrainee: [] });
  await mount();
  await click(rowFor('Someone you asked'));
  await click('Cancel request to Someone you asked');
  assert.match(text(), /Someone you asked will not be asked any more\./);
});

test('when the list of programs sent to you fails, the comparison says it could not be read, with a Retry', async () => {
  full();
  phone.set(SENT_RECORD_KEY, JSON.stringify({ [R(2)]: [entry()] }));
  reads.set(ASSIGNED, { error: 'down' });
  await mount();
  await click(rowFor('Aroha Test'));
  const alert = [...doc().querySelectorAll('[role=alert]')].find((node) => node.textContent!.includes('nothing can be compared yet'));
  assert.ok(alert, text());
  assert.ok(alert.closest('section')?.textContent?.includes('Changed since you sent it'), 'said on the card');
  refreshed.length = 0;
  await click(alert.querySelector('button')!);
  assert.deepEqual([...refreshed].sort(), [ASSIGNED, ASSIGNED, PROGRAMS].sort());
});

for (const [what, key, title] of [['notes', TRAINER_NOTES_KEY, 'Couldn’t read your notes'], ['kept sends', SENT_RECORD_KEY, 'Couldn’t read what you sent']] as const) {
  test(`damaged ${what} can be read again or started again from the main list, with nobody accepted`, async () => {
    full();
    read(RELATIONSHIPS, { asTrainer: [], asTrainee: [] });
    phone.set(key, '{"half');
    await mount();
    assert.ok(text().includes(title), text());
    assert.ok(named('Retry'));
    await click('Start again');
    assert.equal(phone.get(key), '{"half', 'asked first');
    await click([...doc().querySelectorAll('[data-ui=Confirm] button')][0]!);
    assert.equal(phone.has(key), false);
    assert.ok(!text().includes(title));
  });

  test(`damaged ${what} are said once while a person is open`, async () => {
    full();
    phone.set(key, '{"half');
    await mount();
    await click(rowFor('Aroha Test'));
    assert.equal(text().split(title).length - 1, 1);
    await click(rowFor('Aroha Test'));
    await click(rowFor('Kit Test'));
    assert.equal(text().split(title).length - 1, 1);
  });
}

test('with both damaged, each “Start again” says which it clears (#5083)', async () => {
  full();
  phone.set(TRAINER_NOTES_KEY, '{"half');
  phone.set(SENT_RECORD_KEY, '{"half');
  await mount();
  assert.ok(named('Start again: your notes'));
  assert.ok(named('Start again: what you sent'));
});

test('a tick from a person’s own button goes when that send is left (#5083)', async () => {
  two();
  await mount();
  await click(rowFor('Sam Test'));
  await click('Send Sam Test a program');
  await back();
  await settle();
  await click('Send a program');
  await click('Choose Test Base');
  assert.equal(pressed('Sam Test'), 'false');
});

test('“Send Sam Test a program” opens on one they do not have (#5083)', async () => {
  twoPrograms();
  read(sentPath(4), { programs: [theirs('Test Base')] });
  await mount();
  await click('Send a program');
  await click('Choose Test Base');
  await back();
  await settle();
  await click(rowFor('Sam Test'));
  await click('Send Sam Test a program');
  assert.match(text(), /Test Peak/);
  assert.equal(pressed('Sam Test'), 'true');
  await click('Send to 1 person');
  assert.equal((writes[0]!.body as { program: { name: string } }).program.name, 'Test Peak');
});

test('when they have every program it is said, and nobody is ticked (#5083)', async () => {
  twoPrograms();
  read(sentPath(4), { programs: [theirs('Test Base'), theirs('test peak')] });
  await mount();
  await click(rowFor('Sam Test'));
  await click('Send Sam Test a program');
  assert.match(text(), /Sam Test already has all your programs\./);
  await click('Choose Test Base');
  assert.equal(pressed('Sam Test'), 'false');
  // Once a program is chosen the line has been answered, and does not come back with the list.
  await click('Back to your programs');
  await settle();
  assert.doesNotMatch(text(), /already has all your programs/);
});
