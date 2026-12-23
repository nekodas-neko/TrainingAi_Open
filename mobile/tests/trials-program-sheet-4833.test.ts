import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { initialNavigation, push } from '../src/app/navigation/stack.ts';
import { SHEET_NO_SETS, countLines, programSheet, sheetCounts, type SheetProgram } from '../src/features/trials/data/program-sheet.ts';
import { joinedScreen, trialById } from '../src/features/trials/registry.ts';

// #4833 the sheet; #4612 moved it from a Trial to a Share button on the Program screen, with the same text.
const stubs = here('./program-card-stubs.ts');
const dom = await loadDom([
  { from: here('../../src/features/programs/ProgramCard.tsx'), to: stubs, specifiers: ['../../shared/ui', '../../shared/theme/ThemeProvider'] },
]);
const { ProgramCard } = await import('../src/features/programs/ProgramCard.tsx');
const { Share } = (await import('react-native')) as unknown as { Share: { share: (content: { message: string }) => Promise<unknown> } };
const shared: string[] = [];
Share.share = async (content) => {
  shared.push(content.message);
  return {};
};

type Ex = NonNullable<NonNullable<SheetProgram['sessions']>[number]['exercises']>[number];
const ex = (position: number, exerciseName: string, over: Partial<Ex> = {}): Ex => ({ id: `e${position}${exerciseName}`, exerciseName, position, exerciseRole: 'accessory', muscleGroups: [], supersetGroup: null, ...over });
// Four sessions; Monday, Wednesday and Friday are ticked, so "Lower" has no weekday. One superset pair, one deleted exercise.
const full = (): SheetProgram & { id: string; userId: string } => ({
  id: 'p1',
  userId: 'acct-a',
  name: 'Test strength 4-day',
  isActive: true,
  schedule: { type: 'weekly', days: [{ dayOfWeek: 0, sessionId: 's1' }, { dayOfWeek: 2, sessionId: 's2' }, { dayOfWeek: 4, sessionId: 's1' }] },
  sessions: [
    {
      id: 's2',
      name: 'Pull',
      position: 1,
      timeBudgetMinutes: 50,
      exercises: [ex(0, 'Test row', { exerciseRole: 'primary', muscleGroups: ['back', 'biceps'] })],
    },
    {
      id: 's1',
      name: 'Push',
      position: 0,
      timeBudgetMinutes: 60,
      exercises: [
        ex(1, 'Test fly', { muscleGroups: ['chest'], supersetGroup: 0 }),
        ex(0, 'Test press', { exerciseRole: 'primary', muscleGroups: ['chest', 'triceps', 'shoulders'] }),
        ex(2, 'Test pushdown', { muscleGroups: ['triceps'], supersetGroup: 0 }),
        ex(3, 'Test removed lift', { deletedAt: '2026-12-01T00:00:00Z' }),
      ],
    },
    { id: 's3', name: 'Lower', position: 2, timeBudgetMinutes: null, exercises: [ex(0, 'Test squat', { exerciseRole: 'primary', muscleGroups: ['quads'] })] },
    { id: 's4', name: 'Removed day', position: 3, deletedAt: '2026-12-01T00:00:00Z', exercises: [ex(0, 'Test ghost lift')] },
  ],
});

after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('a full program: five counts, sessions in order, exercises in order with role, muscles and superset, weekdays and budget', () => {
  const sheet = programSheet(full());
  assert.deepEqual(sheet.countLines, ['3 sessions', '3 days a week', '5 exercises', '3 main', '6 muscle groups']);
  assert.deepEqual(sheet.sessions.map((s) => s.title), ['Push', 'Pull', 'Lower']);
  assert.deepEqual(sheet.sessions[0].lines, [
    '1. Test press, main, chest, triceps and shoulders',
    '2. Test fly, accessory, superset A, chest',
    '3. Test pushdown, accessory, superset A, triceps',
  ]);
  assert.equal(sheet.sessions[0].when, 'about 60 min, Monday and Friday');
  assert.equal(sheet.sessions[1].when, 'about 50 min, Wednesday');
  assert.equal(sheet.sessions[2].when, 'No set weekday', 'a session with no weekday says so and has no budget to print');
  assert.equal(sheet.schedule, 'Schedule: Monday, Wednesday and Friday.');
  assert.match(sheet.text, /^Test strength 4-day\n3 sessions, 3 days a week, 5 exercises, 3 main, 6 muscle groups\.\nSchedule: Monday, Wednesday and Friday\.\n\nPush \(about 60 min, Monday and Friday\)\n1\. Test press/);
});

test('a deleted exercise and a deleted session are left out and not counted; no sets or reps are printed or worked out', () => {
  const sheet = programSheet(full());
  assert.doesNotMatch(sheet.text, /removed|ghost|Removed day/i);
  assert.equal(sheetCounts(full()).exercises, 5);
  assert.match(sheet.text, new RegExp(SHEET_NO_SETS));
  assert.doesNotMatch(sheet.text, /\b\d+ (sets|reps)\b|\d+ ?× ?\d+/);
});

test('a short program, and one with no schedule: no days a week is said, not guessed', () => {
  const short: SheetProgram = { name: 'Test short', sessions: [{ id: 's', name: 'Only day', position: 0, timeBudgetMinutes: 30, exercises: [ex(0, 'Test curl', { muscleGroups: ['biceps'] })] }] };
  const sheet = programSheet(short);
  assert.deepEqual(sheet.countLines, ['1 session', 'No days a week set', '1 exercise', '0 main', '1 muscle group']);
  assert.equal(sheet.schedule, 'Schedule: none set.');
  assert.equal(sheet.sessions[0].when, 'about 30 min, No set weekday');
  assert.deepEqual(sheet.sessions[0].lines, ['1. Test curl, accessory, biceps']);
});

test('an empty program prints its counts as zero and a session with no exercises says so', () => {
  assert.deepEqual(countLines(sheetCounts({ name: 'Test empty' })), ['0 sessions', 'No days a week set', '0 exercises', '0 main', '0 muscle groups']);
  const sheet = programSheet({ name: 'Test hollow', sessions: [{ id: 's', name: 'Blank', position: 0 }] });
  assert.deepEqual(sheet.sessions[0].lines, ['No exercises yet']);
});

test('a rotation schedule is not turned into weekdays', () => {
  const sheet = programSheet({ name: 'Test rotation', schedule: { type: 'rotation', restAfterN: 3 }, sessions: [{ id: 's', name: 'Day', position: 0, exercises: [] }] });
  assert.equal(sheet.counts.daysPerWeek, 5);
  assert.equal(sheet.schedule, 'Schedule: a rest day after every 3 sessions, not set to weekdays.');
  assert.equal(sheet.sessions[0].when, 'No set weekday');
});

test('the Program screen’s row shares the same text as the old Trial did', async () => {
  const program = { ...full(), phaseMode: 'automatic' };
  const noop = () => {};
  await dom.act(async () => dom.root.render(dom.h(ProgramCard, { program: program as never, pending: false, busy: false, onEdit: noop, onActivate: noop, onDelete: noop, onReview: noop })));
  await dom.click('Share program sheet');
  assert.deepEqual(shared, [programSheet(full()).text]);
});

test('the Trial has left the hub, and its old screen name opens the Program screen', () => {
  assert.equal(trialById('program-sheet'), null);
  assert.equal(joinedScreen('more-trial-program-sheet'), 'programs');
  assert.equal(push(initialNavigation, { screen: 'more-trial-program-sheet' } as never).stack.at(-1)!.screen, 'programs');
});
