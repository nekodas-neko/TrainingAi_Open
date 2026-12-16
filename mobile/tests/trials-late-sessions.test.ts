import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import {
  NIGHTS,
  eveningStart,
  lateLeftOutLines,
  lateSessions,
  sessionGapLines,
  type LateNight,
  type SessionSpan,
} from '../src/features/trials/data/late-sessions.ts';
import { liftingReadSpec } from '../src/features/trials/data/shared-reads.ts';
import { TRIALS, trialById } from '../src/features/trials/registry.ts';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { defaultTrialState } from '../src/features/trials/data/trial-state.ts';

const TODAY = '2026-12-14';
const TZ = 'Australia/Brisbane'; // UTC+10, no daylight saving
const HOUR = 3_600_000;
/** The instant of a local Brisbane clock time on a date. */
const at = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+10:00`);
const iso = (d: Date) => d.toISOString();

/** A night that woke on `wake` and began at `bed` (local Brisbane). */
const night = (wake: string, bed: Date, extra: Partial<LateNight> = {}): LateNight => ({
  date: wake,
  sleepStart: iso(bed),
  durationHours: 7.5,
  onsetLatencySec: 600,
  lowestHeartRate: 52,
  averageHrvMs: 70,
  ...extra,
});
/** `n` nights, the first waking `from` days ago, each in bed at 22:30 the evening before, with a session ending `gapH` hours before bed. */
function run(from: number, n: number, gapH: number | null, extra: Partial<LateNight> = {}) {
  const nights: LateNight[] = [];
  const sessions: SessionSpan[] = [];
  for (let i = 0; i < n; i++) {
    const wake = shiftDateStr(TODAY, -(from + i));
    const evening = shiftDateStr(wake, -1);
    const bed = at(evening, '22:30');
    nights.push(night(wake, bed, extra));
    if (gapH !== null) {
      const end = new Date(bed.getTime() - gapH * HOUR);
      sessions.push({ startedAt: iso(new Date(end.getTime() - HOUR)), endedAt: iso(end) });
    }
  }
  return { nights, sessions };
}
const merge = (...parts: ReturnType<typeof run>[]) => ({ nights: parts.flatMap((p) => p.nights), sessions: parts.flatMap((p) => p.sessions) });
const group = (r: ReturnType<typeof lateSessions>, key: string) => r.groups.find((g) => g.group === key)!;

test('nights fall into under 2 h, 2 to 4 h, over 4 h and no session, and each group of five shows its four figures with counts', () => {
  const all = merge(run(1, 5, 1), run(6, 5, 3, { onsetLatencySec: 900, durationHours: 7 }), run(11, 5, 6), run(16, 5, null));
  const r = lateSessions(all.sessions, all.nights, TODAY, TZ);
  assert.equal(r.counted, 20);
  assert.deepEqual(r.groups.map((g) => [g.group, g.days]), [['under2', 5], ['twoToFour', 5], ['over4', 5], ['none', 5]]);
  const mid = sessionGapLines(group(r, 'twoToFour'));
  assert.deepEqual(mid.lines, [
    'Time to fall asleep: 15 min (5 nights)',
    'Sleep: 7 h (5 nights)',
    'Resting heart rate: 52 bpm (5 nights)',
    'HRV: 70 ms (5 nights)',
  ]);
  assert.equal(mid.title, 'Session ended 2 to 4 h before bed');
  assert.equal(
    mid.label,
    'Session ended 2 to 4 h before bed, 5 nights. Time to fall asleep: 15 min (5 nights). Sleep: 7 h (5 nights). Resting heart rate: 52 bpm (5 nights). HRV: 70 ms (5 nights).',
  );
});

test('a group under the floor says "not enough nights" with its count and shows no figure', () => {
  const all = merge(run(1, 4, 1), run(6, 6, 3));
  const r = lateSessions(all.sessions, all.nights, TODAY, TZ);
  const under = sessionGapLines(group(r, 'under2'));
  assert.deepEqual(under.lines, ['Not enough nights yet: 4 of at least 5']);
  assert.equal(under.label, 'Session ended under 2 h before bed: Not enough nights yet: 4 of at least 5.');
  assert.deepEqual(sessionGapLines(group(r, 'none')).lines, ['Not enough nights yet: 0 of at least 5']);
});

test('the gap edges: exactly 2 h and exactly 4 h sit in the middle group', () => {
  const all = merge(run(1, 5, 2), run(6, 5, 4), run(11, 5, 1.99));
  const r = lateSessions(all.sessions, all.nights, TODAY, TZ);
  assert.equal(group(r, 'twoToFour').days, 10);
  assert.equal(group(r, 'under2').days, 5);
});

test('a session that ends after midnight belongs to that evening: bed at 01:30 after a session ending 00:10 is under 2 h', () => {
  const wake = '2026-12-10';
  const bed = at('2026-12-10', '01:30');
  const sessions: SessionSpan[] = [{ startedAt: iso(at('2026-12-09', '23:00')), endedAt: iso(at('2026-12-10', '00:10')) }];
  const r = lateSessions(sessions, [night(wake, bed)], TODAY, TZ);
  assert.equal(group(r, 'under2').days, 1);
  assert.equal(group(r, 'none').days, 0);
  assert.equal(eveningStart(bed, TZ).toISOString(), at('2026-12-09', '12:00').toISOString(), 'a bed after midnight belongs to the evening before');
});

test('a session that ended after bedtime, or before midday, is not that evening’s session', () => {
  const bed = at('2026-12-09', '22:30');
  const after: SessionSpan = { startedAt: iso(at('2026-12-09', '22:40')), endedAt: iso(at('2026-12-09', '23:40')) };
  const morning: SessionSpan = { startedAt: iso(at('2026-12-09', '06:30')), endedAt: iso(at('2026-12-09', '07:30')) };
  const r = lateSessions([after, morning], [night('2026-12-10', bed)], TODAY, TZ);
  assert.equal(group(r, 'none').days, 1);
});

test('a night with no sleep record is not a night: it is counted as left out, never grouped', () => {
  const all = run(1, 5, 1);
  const r = lateSessions(all.sessions, all.nights, TODAY, TZ);
  assert.equal(r.counted, 5);
  assert.equal(r.noSleep, NIGHTS - 5);
  assert.ok(lateLeftOutLines(r).includes(`${NIGHTS - 5} nights left out: no measured full night of sleep.`));
  const none = lateSessions([], [], TODAY, TZ);
  assert.equal(none.counted, 0);
  assert.equal(none.noSleep, NIGHTS);
  assert.ok(none.groups.every((g) => g.days === 0 && !g.enough));
});

test('two sessions in one evening: the later one counts', () => {
  const all = run(1, 5, 5);
  // Each night also has a second session that ended 1 h before bed.
  const second: SessionSpan[] = all.nights.map((n) => {
    const end = new Date(new Date(n.sleepStart!).getTime() - HOUR);
    return { startedAt: iso(new Date(end.getTime() - 1800_000)), endedAt: iso(end) };
  });
  const r = lateSessions([...all.sessions, ...second], all.nights, TODAY, TZ);
  assert.equal(group(r, 'under2').days, 5);
  assert.equal(group(r, 'over4').days, 0);
  // The order the sessions arrive in does not matter.
  const reversed = lateSessions([...second, ...all.sessions], all.nights, TODAY, TZ);
  assert.equal(group(reversed, 'under2').days, 5);
});

test('a daylight-saving night counts real elapsed time, not the clock', () => {
  const sydney = 'Australia/Sydney'; // clocks go 02:00 -> 03:00 on 4 Oct 2026
  const bed = new Date('2026-10-04T03:30:00+11:00');
  const end = new Date('2026-10-03T23:00:00+10:00');
  assert.equal((bed.getTime() - end.getTime()) / HOUR, 3.5, 'only 3.5 h pass, though the clock reads 4.5 h');
  const r = lateSessions([{ startedAt: iso(new Date(end.getTime() - HOUR)), endedAt: iso(end) }], [night('2026-10-04', bed)], '2026-10-10', sydney);
  assert.equal(group(r, 'twoToFour').days, 1);
  assert.equal(group(r, 'over4').days, 0);
  assert.equal(eveningStart(bed, sydney).toISOString(), new Date('2026-10-03T12:00:00+10:00').toISOString());
  // The end of daylight saving: clocks go 03:00 -> 02:00 on 5 Apr 2026, a 25-hour day.
  const bed2 = new Date('2026-04-05T01:30:00+11:00');
  const end2 = new Date('2026-04-04T22:00:00+11:00');
  const r2 = lateSessions([{ startedAt: iso(new Date(end2.getTime() - HOUR)), endedAt: iso(end2) }], [night('2026-04-05', bed2)], '2026-04-10', sydney);
  assert.equal(group(r2, 'twoToFour').days, 1, '3.5 h of real time');
});

test('a night marked partial or still provisional is left out, as Weekday versus weekend leaves it out', () => {
  const all = run(1, 6, 1);
  all.nights[0] = { ...all.nights[0], partialNightAt: '2026-12-13T08:00:00Z' };
  all.nights[1] = { ...all.nights[1], provisional: true };
  all.nights[2] = { ...all.nights[2], recordingIncomplete: true };
  const r = lateSessions(all.sessions, all.nights, TODAY, TZ);
  assert.equal(group(r, 'under2').days, 3);
});

test('a session whose end was never recorded is not guessed: its night is left out and counted', () => {
  const all = run(1, 5, 1);
  const bed = new Date(all.nights[0].sleepStart!);
  const open: SessionSpan = { startedAt: iso(new Date(bed.getTime() - 3 * HOUR)), endedAt: null };
  const noEnd = lateSessions([open, ...all.sessions.slice(1)], all.nights, TODAY, TZ);
  assert.equal(noEnd.noSessionEnd, 1);
  assert.equal(noEnd.counted, 4);
  assert.ok(lateLeftOutLines(noEnd).some((l) => l.includes('1 night left out: a session that evening has no end time.')));
  // An older server sends no endedAt at all.
  const old = lateSessions([{ startedAt: open.startedAt }], [all.nights[0]], TODAY, TZ);
  assert.equal(old.noSessionEnd, 1);
});

test('a night with no bedtime, or outside the 56 nights, is not placed in a group', () => {
  const all = run(1, 5, 1);
  const noBed = { ...all.nights[0], sleepStart: null };
  const old = night(shiftDateStr(TODAY, -NIGHTS), at(shiftDateStr(TODAY, -NIGHTS - 1), '22:30'));
  const r = lateSessions(all.sessions, [noBed, old, ...all.nights.slice(1)], TODAY, TZ);
  assert.equal(r.noBedtime, 1);
  assert.equal(r.counted, 4);
});

test('a figure recorded on too few of a group’s nights is withheld on its own', () => {
  const all = run(1, 6, 1);
  all.nights.forEach((n, i) => { if (i < 3) n.averageHrvMs = null; });
  const lines = sessionGapLines(group(lateSessions(all.sessions, all.nights, TODAY, TZ), 'under2')).lines;
  assert.equal(lines[3], 'HRV: not enough nights yet: 3 of at least 5');
  assert.equal(lines[1], 'Sleep: 7 h 30 min (6 nights)');
});

test('the Trial is in the hub, off, reads the shared lifting read, and forgets only the shared nights view', () => {
  const trial = trialById('late-sessions')!;
  assert.ok(trial);
  assert.equal(defaultTrialState()['late-sessions'].on, false);
  assert.ok(TRIALS.some((t) => t.id === 'late-sessions'));
  assert.deepEqual(TRIAL_VIEWS['late-sessions']().map((v) => v.path), ['/api/sleep-sessions']);
  assert.deepEqual(liftingReadSpec.query, { days: '180' });
  const screen = readFileSync(new URL('../src/features/trials/screens/LateSessionsTrialScreen.tsx', import.meta.url), 'utf8');
  assert.match(screen, /useTrialResource\(liftingReadSpec, gate\)/);
  assert.doesNotMatch(screen, /you should|try to|recommend|aim for|cutoff|better|worse/i);
  assert.match(screen, /<GroupCard\b/);
});
