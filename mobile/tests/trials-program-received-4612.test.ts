import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control, reset } from './fixtures/trials-group-d-stubs.ts';
import { TRIAL_VIEWS, forgetTrialViews } from '../src/features/trials/data/trial-resources.ts';
import { TRIAL_JOINS, joinedScreen, trialById } from '../src/features/trials/registry.ts';
import { followRows } from '../src/features/trials/data/programme-follow.ts';
import { fitGroups, fitRows, trainedWeekdays } from '../src/features/trials/data/week-fit.ts';
import { newsRows } from '../src/features/trials/data/whats-new.ts';
import { carriedRecord } from '../src/features/trials/data/trial-state.ts';

// #4612: Program follow-through, What's new and Week fit are one screen, "A program I was sent". Made-up names only.
const stubs = here('./trials-group-d-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const kit = ['../../../shared/ui', '../../../shared/theme/ThemeProvider'];
const dom = await loadDom([
  {
    from: src('screens/ProgramReceivedTrialScreen.tsx'),
    to: stubs,
    specifiers: [
      ...kit,
      '../../../shared/ui/undo/UndoProvider',
      '../../account/AccountProvider',
      '../../workouts/data/useWorkoutAction',
      '../../workouts/data/WorkoutDataProvider',
      '../../workouts/WorkoutProvider',
      '../data/useTrials',
      '../data/useTrialResource',
      '../components/InlineRetry',
    ],
  },
  { from: src('components/JoinedPage.tsx'), to: stubs, specifiers: [...kit, './TrialOff'] },
  { from: src('components/ReadFailedCard.tsx'), to: stubs, specifiers: ['../../../shared/ui'] },
  { from: src('components/Part.tsx'), to: stubs, specifiers: kit },
  { from: src('components/FigureRow.tsx'), to: stubs, specifiers: ['../../../shared/ui'] },
  { from: src('components/WeekFitStrip.tsx'), to: stubs, specifiers: kit },
]);
const { ProgramReceivedTrialScreen } = await import('../src/features/trials/screens/ProgramReceivedTrialScreen.tsx');
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const stops = () => [...doc().querySelectorAll('[data-accessible]')].map((node) => node.getAttribute('aria-label')!);
const buttons = () => [...doc().querySelectorAll('button')];
const named = (name: string) => buttons().find((b) => b.getAttribute('aria-label') === name || b.textContent === name)!;
const press = (name: string) => dom.act(async () => void (named(name) as HTMLElement).click());
const render = async () => {
  await dom.act(async () => dom.root.render(dom.h(ProgramReceivedTrialScreen, { onBack: () => {} })));
  await dom.act(async () => dom.wait(10));
};

const USER = 'acct-a';
const TODAY = '2026-12-17'; // A Thursday.
const ASSIGNED = '/api/trainer/assigned-to-me';
const PROGRAMS = '/api/workout-templates';
const LIFTS = '/api/trials/lifting-sessions';
const DONE = '/api/trials/program-sessions';
const IDS = '/api/trials/program-exercise-ids';

const assignment = (n: number, over: Record<string, unknown> = {}) => ({
  assignmentId: `a${n}`,
  programId: `p${n}`,
  name: `Test Base ${n}`,
  isActive: false,
  assignedAt: `2026-12-1${n}T02:00:00.000Z`,
  trainer: { id: 't1', displayName: 'Sam Test', name: null, avatar: null },
  ...over,
});
const program = (id: string, days: number[], exercises: string[], over: Record<string, unknown> = {}) => ({
  id,
  userId: USER,
  name: `Program ${id}`,
  isActive: false,
  schedule: { type: 'weekly' as const, days: days.map((dayOfWeek) => ({ dayOfWeek, sessionId: 's' })) },
  sessions: [{ id: `s-${id}`, name: 'Day', position: 0, exercises: exercises.map((exerciseName, position) => ({ exerciseName, position })) }],
  ...over,
});
const ids = (...list: string[]) => ({ sessions: [{ position: 0, exercises: list.map((exerciseId, position) => ({ position, exerciseId })) }] });
const lift = (date: string) => ({ date, startedAt: `${date}T09:00:00.000Z` });
const LIFTED = ['2026-11-16', '2026-11-23', '2026-11-30', '2026-11-18', '2026-11-25', '2026-12-04', '2026-12-11', '2026-11-21'].map(lift);
const sent = program('p1', [0, 2, 5], ['Test row', 'Test squat', 'Test thrust']);
const mine = program('mine', [0, 2, 4], ['Test row'], { isActive: true });
const read = (path: string, data: unknown) => (control.reads[path] = { data });
const fail = (path: string) => (control.reads[path] = { data: null, loading: false, error: 'down' });
const full = () => {
  read(ASSIGNED, { assignments: [assignment(1)] });
  read(PROGRAMS, { programs: [sent, mine] });
  read(LIFTS, { sessions: LIFTED });
  read(DONE, { sessions: [] });
  read(`${IDS}?programId=p1`, ids('x1', 'x2', 'x3'));
  read(`${IDS}?programId=mine`, ids('x1'));
};

beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 17, 2, 0, 0) });
  reset();
});
afterEach(async () => {
  await dom.act(async () => dom.root.render(null));
  mock.timers.reset();
});
after(async () => dom.act(async () => dom.root.render(null)));

test('the hub lists it once in place of the three, the old names open it, and a switch that was on stays on', async () => {
  const join = TRIAL_JOINS.find((entry) => entry.into === 'program-received')!;
  assert.deepEqual(join.from.map((old) => old.id), ['program-follow', 'whats-new', 'program-week-fit']);
  assert.equal(trialById('program-received')?.name, 'A program I was sent');
  for (const old of join.from) {
    assert.equal(trialById(old.id), null, old.id);
    assert.equal(joinedScreen(old.screen), 'more-trial-program-follow');
    assert.equal(carriedRecord({ [old.id]: { on: true } }, join)?.on, true, old.id);
    assert.notEqual(carriedRecord({ [old.id]: { on: false } }, join)?.on, true, old.id);
  }
  assert.deepEqual(TRIAL_VIEWS['program-received'](), [{ path: ASSIGNED }]);
  const forgot = async (stillOn: Parameters<typeof forgetTrialViews>[2]) => {
    const forgotten: unknown[] = [];
    await forgetTrialViews({ forgetViews: async (views) => void forgotten.push(...views) }, 'program-received', stillOn);
    return forgotten.length;
  };
  assert.equal(await forgot([]), 1);
  assert.equal(await forgot(['people-training']), 0);
});

test('one block says what is new, how it fits and offers the switch, with the old screens’ own figures', async () => {
  full();
  await render();
  const [news] = newsRows([assignment(1)], [sent, mine], USER, undefined, {
    p1: ids('x1', 'x2', 'x3'),
    mine: ids('x1'),
  });
  assert.equal(news.facts!.sessions, 3);
  assert.equal(news.facts!.yours, 3);
  assert.match(text(), /Test Base 1From Sam Test · sent 6 days agoSwitched off/);
  assert.ok(stops().includes('Sessions a week: 3. Yours now: 3'));
  assert.ok(stops().some((s) => s.startsWith('New exercises: 2. 1 of 3 exercises are in your active program already. New to you: Test squat, Test thrust.')), stops().join(' | '));
  assert.equal(news.lines[1], '1 of 3 exercises are in your active program already.');
  const [fit] = fitRows([assignment(1)], [sent, mine], USER, trainedWeekdays(LIFTED, TODAY));
  assert.ok(stops().includes(`${fit.programLine} ${fit.trainedLine}`), 'the week reads as on the old screen');
  assert.ok(stops().includes('Mon, Wed: you train these.'));
  assert.ok(stops().includes('Sat: you rarely train.'));
  assert.ok(named('Switch on Test Base 1'));
  const [follow] = followRows([assignment(1)], [sent, mine], USER, 'Australia/Brisbane', TODAY, undefined, []);
  assert.equal(follow.active, false);
  assert.match(text(), /nothing goes back to your trainer/);
});

test('a day trained in two of the four weeks is one you train, in one it is not', () => {
  const cell = (day: string, weeks: number) => ({ day, weeks, scheduled: true });
  assert.deepEqual(
    fitGroups([cell('Mon', 2), cell('Tue', 1), { day: 'Wed', weeks: 4, scheduled: false }]).map((g) => [g.days, g.key]),
    [['Mon', 'train'], ['Tue', 'rarely']],
  );
});

test('one you follow says so with its sessions, and has no switch', async () => {
  full();
  read(ASSIGNED, { assignments: [assignment(1, { isActive: true })] });
  read(PROGRAMS, { programs: [{ ...sent, isActive: true }] });
  read(DONE, { sessions: [{ date: '2026-12-11', programId: 'p1', programSessionId: 's' }] });
  await render();
  assert.match(text(), /Switched on/);
  assert.match(text(), /done since your first session/);
  assert.match(text(), /This is your active program\./);
  assert.equal(named('Switch it on'), undefined);
});

test('switching it on saves that program active, once, however fast it is tapped', async () => {
  full();
  let release = () => {};
  control.save = () => new Promise<void>((done) => (release = done));
  await render();
  await press('Switch on Test Base 1');
  await press('Switch on Test Base 1');
  assert.equal(control.saved.length, 1);
  assert.equal(control.saved[0].id, 'p1');
  assert.equal(control.saved[0].isActive, true);
  await dom.act(async () => release());
});

test('a lost answer says so and reads the programs again', async () => {
  full();
  control.save = async () => {
    throw new Error('No answer');
  };
  await render();
  await press('Switch on Test Base 1');
  assert.match(text(), /Program: No answer/);
  assert.deepEqual(control.retried, [PROGRAMS]);
});

test('while the lists are read it shows a placeholder, never "nothing sent" or "no sessions"', async () => {
  await render();
  assert.ok(doc().querySelector('[data-ui=Skeleton]'));
  assert.doesNotMatch(text(), /Nothing sent|No sessions|Couldn’t load/);
});

test('a failed list of what was sent shows the failed card, and its Retry reads it again', async () => {
  full();
  fail(ASSIGNED);
  await render();
  assert.match(text(), /Couldn’t load the programs sent to you/);
  assert.doesNotMatch(text(), /Nothing sent/);
  await press('Retry');
  assert.deepEqual(control.retried, [ASSIGNED]);
});

test('nothing sent is said only once the list has answered', async () => {
  read(ASSIGNED, { assignments: [] });
  await render();
  assert.match(text(), /Nothing sent yet/);
});

test('failed programs still show what was sent, with a Retry and no guess; each other failed read has its own', async () => {
  full();
  fail(PROGRAMS);
  await render();
  assert.match(text(), /Test Base 1From Sam Test · sent 6 days agoSwitched off/);
  assert.doesNotMatch(text(), /Not on this phone|Nothing sent/);
  await press('Retry Test Base 1, your programs');
  assert.deepEqual(control.retried, [PROGRAMS]);

  await dom.act(async () => dom.root.render(null));
  reset();
  full();
  fail(LIFTS);
  await render();
  assert.match(text(), /You trained: not read\./);
  assert.doesNotMatch(text(), /You rarely train|no finished sessions/);
  await press('Retry your workouts');
  assert.deepEqual(control.retried, [LIFTS]);

  await dom.act(async () => dom.root.render(null));
  reset();
  full();
  read(ASSIGNED, { assignments: [assignment(1, { isActive: true })] });
  fail(DONE);
  await render();
  assert.doesNotMatch(text(), /No sessions finished/);
  await press('Retry your program sessions');
  assert.deepEqual(control.retried, [DONE]);
});

test('a program not on the phone says so, and its Retry reads the two lists again', async () => {
  full();
  read(PROGRAMS, { programs: [mine] });
  await render();
  assert.match(text(), /Not on this phone yet/);
  await press('Retry Test Base 1, program');
  assert.deepEqual(control.retried, [ASSIGNED, PROGRAMS]);
});

test('failed exercise ids keep the rest, and Retry reads them again', async () => {
  full();
  fail(`${IDS}?programId=mine`);
  await render();
  assert.match(text(), /3 exercises in it\. Which are in your active program: not on this phone yet\./);
  assert.ok(stops().includes('Mon, Wed: you train these.'));
  await press('Retry From Sam Test, Test Base 1, which exercises you already do');
  assert.deepEqual([...control.retried].sort(), [`${IDS}?mine`, `${IDS}?p1`]);
});

test('two programs make two blocks, each with its own switch, newest first', async () => {
  full();
  read(ASSIGNED, { assignments: [assignment(1), assignment(2)] });
  read(PROGRAMS, { programs: [sent, program('p2', [1], ['Test row']), mine] });
  await render();
  const names = buttons().map((b) => b.getAttribute('aria-label')).filter((l) => l?.startsWith('Switch on'));
  assert.deepEqual(names, ['Switch on Test Base 2', 'Switch on Test Base 1']);
});

test('off reads nothing and shows nothing; a switch that cannot be read shows only the failed card with its Retry', async () => {
  full();
  control.gate = 'off';
  await render();
  assert.equal(text(), 'off');
  assert.ok(control.asked.every((a) => a.gate === 'off'));
  assert.equal(control.pull, null);

  await dom.act(async () => dom.root.render(null));
  reset();
  full();
  control.gate = 'failed';
  await render();
  assert.match(text(), /Couldn’t load A program I was sent/);
  assert.ok(control.asked.every((a) => a.gate === 'failed'));
  await press('Retry');
  assert.equal(control.switchRetries, 1);
  assert.equal(control.refreshed, 0);
});

test('one pull reads each thing on screen once', async () => {
  full();
  await render();
  await dom.act(async () => control.pull!());
  assert.deepEqual([...control.retried].sort(), [ASSIGNED, `${IDS}?mine`, `${IDS}?p1`, DONE, LIFTS, PROGRAMS].sort());
});

// ── The review of the joined screen (#5098) ────────────────────────────────────────────────────────────────

const readAt = (assigned: number, programs: number) => (control.readAt = { [ASSIGNED]: assigned, [PROGRAMS]: programs });
/** The saved received list says the program is on; the phone's own copy says it is off. */
const disagree = () => {
  full();
  read(ASSIGNED, { assignments: [assignment(1, { isActive: true })] });
};

test('saved list on, phone off, phone newer: it reads switched off, with the switch', async () => {
  disagree();
  readAt(1000, 2000);
  await render();
  assert.match(text(), /Switched off/);
  assert.doesNotMatch(text(), /Switched on/);
  assert.ok(named('Switch on Test Base 1'));
});

test('a program change still waiting to upload is newer than any saved list', async () => {
  disagree();
  readAt(2000, 1000);
  control.pending = 1;
  await render();
  assert.match(text(), /Switched off/);
  assert.ok(named('Switch on Test Base 1'));
});

test('saved list on and newer than the phone’s copy: it reads switched on and can still be switched on here', async () => {
  disagree();
  readAt(2000, 1000);
  await render();
  // #5083: one statement, not "Switched on" beside a "Switch it on" button.
  assert.match(text(), /Switched off on this phone/);
  assert.doesNotMatch(text(), /Switched on/);
  await press('Switch on Test Base 1');
  assert.equal(control.saved[0].id, 'p1');
  assert.equal(control.saved[0].isActive, true);
});

test('an exercise match that could not be made is spoken without an empty count', async () => {
  full();
  fail(`${IDS}?programId=mine`);
  await render();
  const spoken = stops().find((s) => s.startsWith('New exercises'))!;
  assert.equal(spoken, 'New exercises: 3 exercises in it. Which are in your active program: not on this phone yet.');
});

test('a set-aside edit of a program the list says is on leaves the card on (#5083)', async () => {
  full();
  read(PROGRAMS, { programs: [{ ...sent, isActive: true }, { ...mine, isActive: false }] });
  control.changes = [{ kind: 'program_save', targetId: 'p1', program: { isActive: true }, rejected: { attempts: 99 } }];
  await render();
  assert.match(text(), /Switched on/);
  assert.ok(!named('Switch on Test Base 1'));
});

test('a sent copy in use after your active program was deleted reads as active and can still be switched on (#5199)', async () => {
  full();
  read(PROGRAMS, { programs: [sent] });
  await render();
  assert.match(text(), /Test Base 1From Sam Test · sent 6 days agoActive/);
  assert.match(text(), /This is your active program\./);
  assert.ok(named('Switch on Test Base 1'));
});
