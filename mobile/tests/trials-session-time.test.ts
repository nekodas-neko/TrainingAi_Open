import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { TRIALS, trialById } from '../src/features/trials/registry.ts';
import { TRIAL_VIEWS, forgetTrialViews } from '../src/features/trials/data/trial-resources.ts';
import { defaultTrialState } from '../src/features/trials/data/trial-state.ts';
import {
  hasSessions,
  liftLines,
  restText,
  sessionTimeSpec,
  sessionTimeView,
  type SessionTime,
  type TimedSession,
} from '../src/features/trials/data/session-time.ts';

// Made-up sessions: minutes for the whole session, under load, resting between sets, between exercises and the rest.
const session = (day: number, total = 60, load = 6, rest = 24, between = 9, other = 21): TimedSession => ({
  date: `2026-12-${String(day).padStart(2, '0')}`,
  startedAt: `2026-12-${String(day).padStart(2, '0')}T00:00:00.000Z`,
  totalMin: total,
  loadMin: load,
  restMin: rest,
  betweenMin: between,
  otherMin: other,
});
const data = (sessions: TimedSession[], extra: Partial<SessionTime> = {}): SessionTime => ({ sessions, lifts: [], considered: sessions.length, runaway: 0, ...extra });
const days = (n: number, make: (i: number) => TimedSession = (i) => session(i + 1)) => Array.from({ length: n }, (_, i) => make(i));

test('the medians of a full history, each with its count, and one summary line', () => {
  // Totals 50, 55, 60, 65, 70: the middle one is 60. Load 4 to 8: 6.
  const view = sessionTimeView(data(days(5, (i) => session(i + 1, 50 + i * 5, 4 + i, 20 + i * 2, 9, 17 + i))));
  assert.equal(view.enough, true);
  assert.deepEqual(
    view.figures.map((f) => [f.label, f.text]),
    [
      ['Total time', '1h 00m (5 sessions)'],
      ['Under load', '6 min (5 sessions)'],
      ['Resting between sets', '24 min (5 sessions)'],
      ['Between exercises', '9 min (5 sessions)'],
      ['Everything else', '19 min (5 sessions)'],
    ],
  );
  assert.equal(view.summary, 'The median session ran 1h 00m: 6 min under load, 24 min resting between sets, 9 min between exercises and 19 min for everything else.');
  assert.equal(
    view.label,
    'Median of your last 5 sessions. Total time: 1 hour (5 sessions). Under load: 6 minutes (5 sessions). Resting between sets: 24 minutes (5 sessions). Between exercises: 9 minutes (5 sessions). Everything else: 19 minutes (5 sessions).',
  );
});

test('a short history of 4 sessions is withheld with its count; an empty one has no sessions to show', () => {
  const short = sessionTimeView(data(days(4)));
  assert.equal(short.enough, false);
  assert.equal(short.summary, null);
  assert.ok(short.figures.every((f) => f.median === null && f.text === 'not enough sessions yet: 4 of at least 5'));
  assert.equal(short.label, 'Median of your last 4 sessions: not enough sessions yet: 4 of at least 5.');
  assert.equal(hasSessions(data([])), false);
  assert.equal(hasSessions(data(days(1))), true);
  assert.equal(sessionTimeView(data([])).label, 'Median of your last 0 sessions: not enough sessions yet: 0 of at least 5.');
  assert.equal(sessionTimeView(data(days(20))).figures[0].text, '1h 00m (20 sessions)');
});

test('sessions left out for a timer that ran on are counted in words', () => {
  assert.equal(sessionTimeView(data(days(5), { runaway: 2, considered: 7 })).leftOut, '2 sessions left out: a set or a rest timer ran on.');
  assert.equal(sessionTimeView(data(days(5), { runaway: 1, considered: 6 })).leftOut, '1 session left out: a set or a rest timer ran on.');
  assert.equal(sessionTimeView(data(days(5))).leftOut, null);
});

test('each lift’s median rest sits beside its planned rest, each with its sets, and a thin figure shows no number', () => {
  const lines = liftLines([
    { exerciseName: 'Squat', restSets: 14, medianRestSec: 125, plannedSets: 14, medianPlannedSec: 150 },
    { exerciseName: 'Curl', restSets: 9, medianRestSec: 45, plannedSets: 0, medianPlannedSec: null },
    { exerciseName: 'Row', restSets: 3, medianRestSec: 90, plannedSets: 3, medianPlannedSec: 90 },
  ]);
  assert.deepEqual(lines.map((l) => l.text), [
    'Rest: 2 min 5 s (14 sets), planned: 2 min 30 s (14 sets)',
    'Rest: 45 s (9 sets), planned: none set',
    'Rest: not enough sets yet: 3 of at least 5, planned: not enough sets yet: 3 of at least 5',
  ]);
  assert.equal(lines[0].label, 'Squat, median rest: 2 min 5 s (14 sets). Planned rest: 2 min 30 s (14 sets).');
  assert.equal(restText(60), '1 min');
  assert.equal(restText(59.6), '1 min');
  assert.equal(restText(0), '0 s');
});

test('the read answers the route’s shape, asks for 20 sessions and is held in memory only', () => {
  assert.equal(sessionTimeSpec.path, '/api/trials/session-time');
  assert.deepEqual(sessionTimeSpec.query, { sessions: '20' });
  assert.equal(sessionTimeSpec.cache(), false);
  assert.ok(sessionTimeSpec.schema.safeParse(data(days(2), { lifts: [{ exerciseName: 'Squat', restSets: 3, medianRestSec: 100, plannedSets: 0, medianPlannedSec: null }] })).success);
  assert.equal(sessionTimeSpec.schema.safeParse({ sessions: [{ date: 'x' }], lifts: [], considered: 0, runaway: 0 }).success, false);
  assert.equal(sessionTimeSpec.schema.safeParse({ ...data(days(1)), sessions: [{ ...session(1), loadMin: -1 }] }).success, false, 'a negative minute is not read');
});

test('it is in the hub, off until switched on, and has nothing saved to forget', async () => {
  const trial = trialById('session-timing')!;
  assert.ok(trial);
  assert.equal(trial.screen, 'more-trial-session-timing');
  assert.ok(trial.sentence.endsWith('.') && trial.sentence.length > 40);
  assert.equal(defaultTrialState()['session-timing'].on, false);
  assert.equal(new Set(TRIALS.map((t) => t.screen)).size, TRIALS.length);
  assert.deepEqual(TRIAL_VIEWS['session-timing'](), []);
  const forgotten: unknown[] = [];
  await forgetTrialViews({ forgetViews: async (views: unknown[]) => void forgotten.push(...views) } as never, 'session-timing', ['day-comparisons']);
  assert.deepEqual(forgotten, []);
});

test('the screen reads through the gate, labels its cards for TalkBack, names its states and gives no advice or verdict', () => {
  const root = new URL('../src/features/trials/', import.meta.url);
  const screen = readFileSync(new URL('screens/SessionTimingTrialScreen.tsx', root), 'utf8');
  assert.match(screen, /useTrialResource\(sessionTimeSpec, gate\)/);
  assert.equal([...screen.matchAll(/useTrialResource\(/g)].length, 2, 'the lengths and the split, each failing on its own');
  assert.match(screen, /<TrialOff \/>/);
  assert.match(screen, /Couldn’t load where the time went/);
  assert.match(screen, /No finished lifting session yet/);
  assert.match(screen, /<Card accessible accessibilityLabel=\{view\.label\}>/);
  assert.match(screen, /accessible accessibilityLabel=\{line\.label\}/);
  for (const source of [screen, readFileSync(new URL('data/session-time.ts', root), 'utf8')]) {
    assert.doesNotMatch(source.replaceAll('.recommendation.sessionId', ''), /you should|try to|recommend|aim for|best for you|worst|better|worse|too long|too short|wasted/i);
    assert.doesNotMatch(source, /colors\.(danger|warning|success)|tones\.(danger|warning)|variant="(danger|warning)"/);
    assert.doesNotMatch(source, /fetch\(|\.post\(|\.put\(/);
  }
});
