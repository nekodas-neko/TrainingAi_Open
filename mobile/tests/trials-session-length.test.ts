import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { liftingReadSpec } from '../src/features/trials/data/shared-reads.ts';
import {
  LENGTH_SESSIONS,
  MAX_SESSION_MIN,
  activeMinutes,
  finishText,
  lengthRow,
  sessionLength,
} from '../src/features/trials/data/session-length.ts';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { TRIALS } from '../src/features/trials/registry.ts';

const TZ = 'Australia/Brisbane';
const TODAY = '2026-12-16';
// A workout that started `day` at 09:00 UTC (7 pm in Brisbane) and ran `min` minutes, `paused` seconds of it paused.
const at = (day: string, min: number) => ({
  startedAt: `${day}T09:00:00.000Z`,
  endedAt: new Date(new Date(`${day}T09:00:00.000Z`).getTime() + min * 60_000).toISOString(),
});
const w = (id: string | null, day: string, min: number, pausedSec: number | null = null) => ({ sessionId: id, pausedSec, ...at(day, min) });

test('a full history: the median and range of the last 8 of this program session, and the budget beside them', () => {
  const reads = [
    ...[54, 58, 60, 62, 62, 65, 68, 71].map((m, i) => w('upper-b', `2026-12-0${i + 1}`, m)),
    w('upper-b', '2026-11-20', 120), // older than the last 8: not counted
    w('lower-a', '2026-12-07', 80),
  ];
  const length = sessionLength(reads, 'upper-b', 60);
  assert.equal(length.count, LENGTH_SESSIONS);
  assert.equal(length.medianMin, 62);
  assert.equal(length.minMin, 54);
  assert.equal(length.maxMin, 71);
  assert.equal(length.budgetMin, 60);
  const row = lengthRow({ id: 'upper-b', name: 'Upper B', budgetMinutes: 60 }, reads, '19:00', TODAY, TZ);
  assert.equal(row.took, 'Last 8 sessions took 54 min to 1h 11m (median 1h 02m).');
  assert.equal(row.budget, 'Time budget: 1h 00m.');
  assert.equal(row.finish, 'Start 7:00 pm: usual finish about 8:02 pm.');
  assert.equal(row.label, 'Upper B Last 8 sessions took 54 minutes to 1 hour 11 minutes (median 1 hour 2 minutes). Time budget: 1 hour. Start 7:00 pm: usual finish about 8:02 pm.', 'TalkBack hears the name, figures, budget and finish together');
  const text = JSON.stringify(row).toLowerCase();
  assert.doesNotMatch(text, /over|under budget|should|try to|late|slow/, 'no verdict on the budget and no advice');
});

test('workouts match by the program session id, never by name', () => {
  // Two sessions the person named alike have different ids; a workout with no id belongs to neither.
  const reads = [w('a', '2026-12-01', 40), w('a', '2026-12-02', 42), w('a', '2026-12-03', 44), w('b', '2026-12-04', 90), w(null, '2026-12-05', 10), w(undefined as unknown as null, '2026-12-06', 10)];
  const a = sessionLength(reads, 'a');
  assert.equal(a.count, 3);
  assert.equal(a.medianMin, 42);
  const b = sessionLength(reads, 'b');
  assert.equal(b.count, 1);
  assert.equal(b.enough, false);
  assert.equal(sessionLength(reads, 'missing').count, 0);
  const source = readFileSync(new URL('../src/features/trials/data/session-length.ts', import.meta.url), 'utf8');
  assert.match(source, /read\.sessionId === programSessionId/);
  assert.doesNotMatch(source, /sessionName|toLowerCase/, 'no matching on a name');
});

test('time paused is taken off, and a workout with no end or a runaway timer is left out and counted', () => {
  assert.equal(Math.round(activeMinutes(w('a', '2026-12-01', 60, 600))!), 50, 'ten minutes paused');
  assert.equal(activeMinutes({ ...w('a', '2026-12-01', 60), endedAt: null }), null);
  assert.equal(activeMinutes({ startedAt: 'nonsense', endedAt: '2026-12-01T10:00:00Z' }), null);
  assert.equal(activeMinutes({ startedAt: '2026-12-01T10:00:00Z', endedAt: '2026-12-01T09:00:00Z' }), null, 'ends before it starts');
  assert.equal(activeMinutes(w('a', '2026-12-01', MAX_SESSION_MIN + 1)), null);
  const length = sessionLength(
    [w('a', '2026-12-04', 50), w('a', '2026-12-03', 52), w('a', '2026-12-02', 600), w('a', '2026-12-01', 54), { sessionId: 'a', startedAt: '2025-01-01T00:00:00Z' }],
    'a',
  );
  assert.equal(length.count, 3);
  assert.equal(length.leftOut, 2);
  const row = lengthRow({ id: 'a', name: 'Pull' }, [w('a', '2026-12-02', 600)], '18:00', TODAY, TZ);
  assert.equal(row.note, '1 session left out: no end time or a timer left running.');
});

test('a short history gives no median, and an empty one says so; a missing budget is said too', () => {
  const short = sessionLength([w('a', '2026-12-01', 50), w('a', '2026-12-02', 60)], 'a', 0);
  assert.equal(short.enough, false);
  assert.equal(short.medianMin, null);
  assert.equal(short.budgetMin, null, 'a budget of 0 is no budget');
  const row = lengthRow({ id: 'a', name: 'Pull', budgetMinutes: 0 }, [w('a', '2026-12-01', 50), w('a', '2026-12-02', 60)], '18:00', TODAY, TZ);
  assert.equal(row.took, 'Not enough sessions yet: 2 of at least 3.');
  assert.equal(row.budget, 'No time budget set.');
  assert.equal(row.finish, null, 'no median, no finish time');
  const empty = lengthRow({ id: 'a', name: 'Pull', budgetMinutes: null }, [], '18:00', TODAY, TZ);
  assert.equal(empty.took, 'Not enough sessions yet: 0 of at least 3.');
  assert.equal(empty.note, null);
});

test('the finish time is shown through formatTimeOfDay in the profile zone, and a finish past midnight says so', () => {
  const length = sessionLength([w('a', '2026-12-01', 62), w('a', '2026-12-02', 62), w('a', '2026-12-03', 62)], 'a');
  assert.equal(finishText(length, '19:00', TODAY, TZ), '8:02 pm');
  assert.equal(finishText(length, '23:30', TODAY, TZ), '12:32 am the next day');
  assert.equal(finishText(length, 'not a time', TODAY, TZ), null);
  // Sydney's clocks go forward at 02:00 on 4 Oct 2026: 62 minutes after 01:30 is 3:32 am on the new clock.
  assert.equal(finishText(length, '01:30', '2026-10-04', 'Australia/Sydney'), '3:32 am');
});

test('the lifting read still parses a server that sends no id or pause, and one that does', () => {
  const base = { startedAt: '2026-12-01T09:00:00Z', date: '2026-12-01', readiness: null, strengthPct: null, avgSetHr: null };
  assert.ok(liftingReadSpec.schema.safeParse({ sessions: [base] }).success);
  const parsed = liftingReadSpec.schema.parse({ sessions: [{ ...base, sessionId: 'a', pausedSec: 120, endedAt: '2026-12-01T10:00:00Z' }] });
  assert.equal(parsed.sessions[0].sessionId, 'a');
  assert.equal(parsed.sessions[0].pausedSec, 120);
});

test('Session time reads through the gate, has nothing saved to forget and sends nothing', () => {
  const trial = TRIALS.find((entry) => entry.id === 'session-timing');
  assert.ok(trial);
  assert.equal(trial.screen, 'more-trial-session-timing');
  assert.ok(trial.sentence.endsWith('.'));
  assert.deepEqual(TRIAL_VIEWS['session-timing'](), []);
  const source = readFileSync(new URL('../src/features/trials/screens/SessionTimingTrialScreen.tsx', import.meta.url), 'utf8');
  assert.match(source, /useTrialGate\('session-timing'/);
  assert.match(source, /useTrialResource\(liftingReadSpec, gate\)/);
  assert.doesNotMatch(source, /\.post\(|\.put\(|fetch\(/);
});
