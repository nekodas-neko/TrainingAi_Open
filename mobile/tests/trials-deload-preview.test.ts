import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { TRIALS } from '../src/features/trials/registry.ts';
import { deloadPreview, sessionsPerWeek, type ProgramWeek, type PreviewPhaseSet, type PreviewProgram } from '../src/features/trials/data/deload-preview.ts';

const TODAY = '2026-12-16';
const read = (date: string, finished = true) => ({
  date,
  startedAt: `${date}T09:00:00.000Z`,
  endedAt: finished ? `${date}T10:00:00.000Z` : null,
});
// 12 sessions in the last 28 days (3 a week), 2 older ones after the program started, 1 before it, 1 never finished.
const recent = Array.from({ length: 12 }, (_, i) => read(shiftDateStr('2026-11-20', i * 2)));
const reads = [...recent, read('2026-11-10'), read('2026-11-12'), read('2026-09-20'), read('2026-12-14', false)];
const SET: PreviewPhaseSet = {
  id: 'set1',
  phases: [
    { name: 'Accumulation', position: 0, durationCycles: 4, phaseType: 'normal' },
    { name: 'Intensification', position: 1, durationCycles: 2, phaseType: 'peak' },
    { name: 'Deload', position: 2, durationCycles: 1, phaseType: 'deload' },
  ],
};
// The program-week read (the app's own position) for a 7-cycle block of 3 sessions each.
const weekAt = (cycleCurrent: number, phaseName: string, blockComplete = false, cycleTotal = 7): ProgramWeek => ({ mode: 'cycle', cycleCurrent, cycleTotal, phaseName, blockComplete, programName: 'Upper Lower' });
const INTENSIFICATION = weekAt(5, 'Intensification');
const PROGRAM: PreviewProgram = {
  id: 'p1',
  name: 'Upper Lower',
  isActive: true,
  phaseMode: 'automatic',
  phaseSetId: 'set1',
  sessionsPerCycle: 3,
};

test('the pace is finished sessions in the last 4 weeks a week', () => {
  assert.equal(sessionsPerWeek(reads, TODAY), 3);
  assert.equal(sessionsPerWeek([], TODAY), null);
  assert.equal(sessionsPerWeek([read('2026-11-18')], TODAY), null, 'a session 28 days back is outside the last 28 days');
});

test('an automatic program: where it is, the phases at this pace, the 8 weeks and when the deload starts', () => {
  const view = deloadPreview(PROGRAM, [SET], reads, TODAY, INTENSIFICATION);
  assert.equal(view.kind, 'ready');
  if (view.kind !== 'ready') return;
  assert.equal(view.now, 'Now: cycle 1 of 2 of Intensify.');
  assert.equal(view.deload, 'The deload phase starts in up to about 2 weeks, after up to about 6 more sessions at 3 a week.');
  assert.equal(view.pace, 'Pace: 3 sessions a week (your last 4 weeks).');
  assert.deepEqual(
    view.phases.map((row) => row.text),
    ['Build: 4 cycles, about 4 weeks', 'Intensify: 2 cycles, about 2 weeks (now)', 'Deload: 1 cycle, about 1 week'],
  );
  assert.equal(view.weeks.length, 8);
  assert.equal(view.weeks[0].text, 'Week 1, from 16 Dec: Intensify');
  assert.equal(view.weeks[2].phase, 'Deload');
  assert.equal(view.weeks[3].text, 'Week 4, from 6 Jan: Deload (last phase finished)');
  assert.equal(view.early, null);
  assert.match(view.label, /Upper Lower Now: cycle 1 of 2 of Intensify./, 'TalkBack hears the figures together with their labels');
  assert.doesNotMatch(JSON.stringify(view).toLowerCase(), /should|try to|recommend|aim for|you need/, 'no advice');
});

test('an anchored program shows the app’s own position, not a count of sessions since it started', () => {
  // Started 1 Oct with 14 finished sessions since (the old count put it in Intensification); the Coach re-anchored the block
  // later, so the app says cycle 1 of the block, in Accumulation.
  const anchored = weekAt(1, 'Accumulation');
  const view = deloadPreview(PROGRAM, [SET], reads, TODAY, anchored);
  assert.equal(view.kind === 'ready' && view.now, 'Now: cycle 1 of 4 of Build.');
  const week = (view.kind === 'ready' ? view.weeks[0] : null)!;
  assert.equal(week.phase, 'Build');
  assert.equal(view.kind === 'ready' && view.phases[0].current, true);
});

test('early-deload sessions do not move the position: it is whatever the program-week read says, whatever the phone holds', () => {
  const extra = [...reads, read('2026-12-10'), read('2026-12-11'), read('2026-12-12')]; // finished sessions the server leaves out of the count
  const a = deloadPreview(PROGRAM, [SET], reads, TODAY, INTENSIFICATION);
  const b = deloadPreview(PROGRAM, [SET], extra, TODAY, INTENSIFICATION);
  assert.equal(a.kind === 'ready' && a.now, 'Now: cycle 1 of 2 of Intensify.');
  assert.equal(b.kind === 'ready' && b.now, 'Now: cycle 1 of 2 of Intensify.');
});

test('the screen reads the position from the program-week read and shows a failed read when it is missing', () => {
  const screen = readFileSync(new URL('../src/features/trials/screens/DeloadTrialScreen.tsx', import.meta.url), 'utf8');
  assert.match(screen, /programWeekSpec/);
  assert.match(screen, /week\.data !== null/);
  const source = readFileSync(new URL('../src/features/trials/data/deload-preview.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /startedAt/, 'no second position formula from the program start');
});

test('a program at its last phase has no later deload; one that has run all its phases says so', () => {
  const lastPhase = [...reads, ...Array.from({ length: 4 }, (_, i) => read(shiftDateStr('2026-12-01', i)))]; // 18 sessions: 6 cycles, in the Deload phase
  const inDeload = deloadPreview(PROGRAM, [SET], lastPhase, TODAY, weekAt(7, 'Deload'));
  assert.equal(inDeload.kind === 'ready' && inDeload.now, 'Now: cycle 1 of 1 of Deload.');
  assert.equal(inDeload.kind === 'ready' && inDeload.deload, 'A deload phase is running now (Deload).');
  const noDeloadSet: PreviewPhaseSet = { id: 'set1', phases: SET.phases.slice(0, 2) };
  const atLast = deloadPreview(PROGRAM, [noDeloadSet], reads, TODAY, weekAt(5, 'Intensification', false, 6));
  assert.equal(atLast.kind === 'ready' && atLast.now, 'Now: cycle 1 of 2 of Intensify.');
  assert.equal(atLast.kind === 'ready' && atLast.deload, 'No deload phase starts in the next 8 weeks at this pace.');
  const finished = deloadPreview(PROGRAM, [SET], [...lastPhase, ...Array.from({ length: 4 }, (_, i) => read(shiftDateStr('2026-12-05', i)))], TODAY, weekAt(7, 'Deload', true));
  assert.equal(finished.kind === 'ready' && finished.now, 'Now: the last phase, Deload, has run its 1 cycle.');
  assert.equal(finished.kind === 'ready' && finished.deload, 'No later deload phase: the program is at its last phase.');
});

test('an early deload week the program already holds is shown, and is running when today falls in it', () => {
  const view = deloadPreview({ ...PROGRAM, earlyDeloadWeekStart: '2027-01-06' }, [SET], reads, TODAY, INTENSIFICATION);
  assert.equal(view.kind === 'ready' && view.early, 'Early deload week set: 6 Jan to 12 Jan.');
  const now = deloadPreview({ ...PROGRAM, earlyDeloadWeekStart: '2026-12-14' }, [SET], reads, TODAY, INTENSIFICATION);
  assert.equal(now.kind === 'ready' && now.deload, 'An early deload week is running now.');
});

test('manual and AI-planned programs say so and where their plan is; nothing else is laid out', () => {
  const manual = deloadPreview({ ...PROGRAM, phaseMode: 'manual' }, [SET], reads, TODAY, INTENSIFICATION);
  assert.equal(manual.kind, 'not-automatic');
  assert.match(manual.label, /Upper Lower is run by hand, not on automatic phases\. It has no phases to lay out; its sessions are on the Programs screen\./);
  const ai = deloadPreview({ ...PROGRAM, phaseMode: 'ai_dynamic' }, [SET], reads, TODAY, INTENSIFICATION);
  assert.match(ai.label, /planned by the AI, not on automatic phases\. Its timeline is on the Plan progress card in Health\./);
  assert.equal(deloadPreview(null, [SET], reads, TODAY, INTENSIFICATION).kind, 'no-program');
});

test('a program that cannot be placed says why instead of guessing', () => {
  assert.match(deloadPreview(PROGRAM, [], reads, TODAY, INTENSIFICATION).label, /its phases could not be read/);
  assert.match(deloadPreview({ ...PROGRAM, sessionsPerCycle: 0 }, [SET], reads, TODAY, INTENSIFICATION).label, /no sessions per cycle/);
  assert.match(deloadPreview(PROGRAM, [SET], reads, TODAY, null).label, /no cycle position/);
  assert.match(deloadPreview(PROGRAM, [SET], reads, TODAY, { mode: 'tenure', weeksRunning: 9, programName: 'Upper Lower' }).label, /no cycle position/);
  assert.match(deloadPreview(PROGRAM, [SET], reads, TODAY, weekAt(5, 'Accumulation')).label, /do not match the position the app shows/);
  assert.equal(deloadPreview({ ...PROGRAM, phaseSetId: 'other' }, [SET], reads, TODAY, INTENSIFICATION).kind, 'cannot-place');
});

test('with no sessions in the last 4 weeks there is a position but no pace, and no invented weeks', () => {
  const old = [read('2026-10-20'), read('2026-10-22'), read('2026-10-24'), read('2026-10-26')];
  const view = deloadPreview(PROGRAM, [SET], old, TODAY, INTENSIFICATION);
  assert.equal(view.kind, 'ready');
  if (view.kind !== 'ready') return;
  assert.equal(view.weeks.length, 0);
  assert.match(view.pace, /No finished sessions in the last 4 weeks/);
  assert.match(view.deload, /later in this program; with no finished sessions in the last 4 weeks there is no date for it\./);
  assert.ok(view.phases.every((row) => row.weeks === null));
});

test('phase positions come from the program’s own helpers and nothing is written', () => {
  const source = readFileSync(new URL('../src/features/trials/data/deload-preview.ts', import.meta.url), 'utf8');
  assert.match(source, /getCurrentPhase\(/);
  assert.match(source, /isDeloadActive\(/);
  assert.match(source, /earlyDeloadWeekDays\(/);
  assert.doesNotMatch(source, /durationCycles \*|durationCycles \//, 'no phase length is worked out here');
  const screen = readFileSync(new URL('../src/features/trials/screens/DeloadTrialScreen.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(screen + source, /\.write\(|POST|PUT|PATCH|DELETE/, 'it writes nothing');
  assert.ok(TRIALS.some((trial) => trial.id === 'deload'));
  assert.deepEqual(TRIAL_VIEWS['deload']().map((view) => view.path), ['/api/body-metadata']);
});

// #4832 items 1 and 2.
const LONG_SET: PreviewPhaseSet = {
  id: 'set1',
  phases: [
    { name: 'Accumulation', position: 0, durationCycles: 6, phaseType: 'normal' },
    { name: 'Deload', position: 1, durationCycles: 1, phaseType: 'deload' },
  ],
};
const SIX: PreviewProgram = { ...PROGRAM, sessionsPerCycle: 6 };
const midCycle = (sessionsCount?: number): NonNullable<ProgramWeek> => ({
  mode: 'cycle',
  cycleCurrent: 5,
  cycleTotal: 7,
  phaseName: 'Accumulation',
  blockComplete: false,
  programName: 'Upper Lower',
  ...(sessionsCount === undefined ? {} : { sessionsCount }),
});

test('a mid-cycle count is used: 6 a cycle, 3 a week, 29 done is 7 more sessions, not 12', () => {
  const view = deloadPreview(SIX, [LONG_SET], reads, TODAY, midCycle(29));
  assert.equal(view.kind, 'ready');
  if (view.kind !== 'ready') return;
  assert.equal(view.deload, 'The deload phase starts in about 3 weeks, after about 7 more sessions at 3 a week.');
});

test('without the count (an older server) it falls back to the start of the cycle and says "up to about"', () => {
  const view = deloadPreview(SIX, [LONG_SET], reads, TODAY, midCycle());
  assert.equal(view.kind, 'ready');
  if (view.kind !== 'ready') return;
  assert.equal(view.deload, 'The deload phase starts in up to about 4 weeks, after up to about 12 more sessions at 3 a week.');
});

test('a count that does not sit inside the cycle the server names is not trusted', () => {
  for (const count of [10, 40, -1, 29.5]) {
    const view = deloadPreview(SIX, [LONG_SET], reads, TODAY, midCycle(count));
    assert.equal(view.kind === 'ready' && view.deload.includes('up to about 12'), true, String(count));
  }
});

test('a position read for another program is not laid over this one', () => {
  const other: ProgramWeek = { ...midCycle(29), programName: 'The program active before' };
  const view = deloadPreview(SIX, [LONG_SET], reads, TODAY, other);
  assert.equal(view.kind, 'cannot-place');
  assert.match(view.line, /do not match the position the app shows/);
  assert.equal(deloadPreview(SIX, [LONG_SET], reads, TODAY, midCycle(29)).kind, 'ready');
});

test('the server says how many sessions make a cycle, and that wins over the program’s setting (#5196)', () => {
  // 2 sessions a cycle, 9 sessions in: cycle 5 of 7, one session in. The program still says 3.
  const view = deloadPreview(PROGRAM, [SET], reads, TODAY, { ...INTENSIFICATION!, sessionsCount: 9, sessionsPerCycle: 2 });
  assert.equal(view.kind, 'ready');
  if (view.kind !== 'ready') return;
  assert.equal(view.now, 'Now: cycle 1 of 2 of Intensify.');
  assert.equal(view.deload, 'The deload phase starts in about 1 week, after about 3 more sessions at 3 a week.');
});
