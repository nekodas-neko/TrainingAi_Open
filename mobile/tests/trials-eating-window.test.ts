import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import {
  GROUPS,
  cards,
  coverageLines,
  dayLabel,
  eatingWindow,
  eatingWindowSpec,
  medians,
  type EatenDay,
} from '../src/features/trials/data/eating-window.ts';
import { TRIALS, trialById } from '../src/features/trials/registry.ts';
import { TRIAL_VIEWS, forgetTrialViews } from '../src/features/trials/data/trial-resources.ts';
import { defaultTrialState } from '../src/features/trials/data/trial-state.ts';

// Brisbane is UTC+10 all year. Made-up days; today is 2026-12-14, so the window is 2026-11-14 to 2026-12-13.
const TZ = 'Australia/Brisbane';
const TODAY = '2026-12-14';
const day = (n: number) => shiftDateStr(TODAY, -n);
// A local clock time on a local day, as the instant the server stores.
const at = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+10:00`).toISOString();
const eaten = (date: string, first: string, last: string, meals = 3, backfilled = 0): EatenDay => ({ date, firstAt: at(date, first), lastAt: at(date, last), meals, backfilled });
const complete = (date: string, extra: Partial<{ foodLoggingComplete: boolean; isToday: boolean }> = {}) => ({
  date,
  isToday: false,
  calories: 2000,
  proteinG: 150,
  foodLoggingComplete: true,
  ...extra,
});
const run = (from: number, n: number, first: string, last: string) => Array.from({ length: n }, (_, i) => eaten(day(from + i), first, last));
const countedOf = (rows: { date: string }[]) => rows.map((r) => complete(r.date));

test('the first and last food, the gap and the medians of the complete days, split into lifting days and other days', () => {
  const rows = [...run(1, 5, '07:30', '19:30'), ...run(6, 5, '09:00', '20:00')];
  const lifting = rows.slice(0, 5).map((r) => r.date);
  const r = eatingWindow(TODAY, TZ, rows, countedOf(rows), lifting);
  assert.equal(r.complete, 10);
  assert.equal(r.days.length, 10);
  const [all, lift, other] = cards(r);
  assert.deepEqual(all.lines, [
    'Median first food: 8:15 am (10 days)',
    'Median last food: 7:45 pm (10 days)',
    'Median gap between them: 11 h 30 min (10 days)',
  ]);
  assert.deepEqual(lift.lines, [
    'Median first food: 7:30 am (5 days)',
    'Median last food: 7:30 pm (5 days)',
    'Median gap between them: 12 h (5 days)',
  ]);
  assert.deepEqual(other.lines, [
    'Median first food: 9:00 am (5 days)',
    'Median last food: 8:00 pm (5 days)',
    'Median gap between them: 11 h (5 days)',
  ]);
  assert.equal(lift.title, 'Lifting days');
  assert.equal(other.title, 'Other days');
  assert.equal(lift.label, 'Lifting days, 5 days. Median first food: 7:30 am (5 days). Median last food: 7:30 pm (5 days). Median gap between them: 12 h (5 days).');
  assert.deepEqual(GROUPS, ['lifting', 'other']);
});

test('a group of 4 days is withheld with its count, and one of 5 shows its medians', () => {
  const rows = run(1, 4, '07:00', '19:00');
  const r = eatingWindow(TODAY, TZ, rows, countedOf(rows), rows.map((x) => x.date));
  const [, lift, other] = cards(r);
  assert.deepEqual(lift.lines, ['Not enough days yet: 4 of at least 5']);
  assert.equal(lift.label, 'Lifting days, 4 days. Not enough days yet: 4 of at least 5.');
  assert.deepEqual(other.lines, ['Not enough days yet: 0 of at least 5']);
  assert.deepEqual(medians(r.days), { n: 4, enough: false, first: null, last: null, gap: null });
  assert.equal(medians(run(1, 5, '07:00', '19:00').map((e, i) => ({ date: e.date, firstMin: 420 + i, lastMin: 1140, gapMin: 720, first: '', last: '', meals: 3, kind: 'other' as const }))).enough, true);
});

test('only days marked complete count, and today and days outside the 30 are left out', () => {
  const rows = [...run(1, 6, '07:00', '19:00'), eaten(TODAY, '07:00', '12:00'), eaten(day(40), '07:00', '19:00')];
  const counted = [
    ...countedOf(rows.slice(0, 5)),
    complete(rows[5].date, { foodLoggingComplete: false }),
    complete(TODAY, { isToday: true }),
    complete(day(40)),
  ];
  const r = eatingWindow(TODAY, TZ, rows, counted, []);
  assert.equal(r.complete, 5, 'the unmarked day, today and the day 40 days back are not counted');
  assert.equal(r.days.length, 5);
  assert.equal(r.from, '2026-11-14');
  assert.equal(r.to, '2026-12-13');
  assert.ok(r.days.every((d) => d.date < TODAY));
});

test('a day with a backfilled meal is left out and counted, with one with a single eating time or no food', () => {
  const rows = [
    ...run(1, 5, '07:00', '19:00'),
    eaten(day(6), '07:00', '19:00', 3, 1),
    eaten(day(7), '12:00', '12:00', 1),
    eaten(day(8), '12:00', '12:00', 2),
  ];
  const counted = [...countedOf(rows), complete(day(9))];
  const r = eatingWindow(TODAY, TZ, rows, counted, []);
  assert.equal(r.complete, 9);
  assert.equal(r.days.length, 5);
  assert.deepEqual([r.backfilled, r.oneTime, r.noFood], [1, 2, 1]);
  assert.deepEqual(coverageLines(r), [
    '9 of 30 days were marked complete; 5 days are shown.',
    '1 day left out: a meal was added after the day.',
    '2 days left out: only one eating time.',
    '1 day left out: no food logged.',
  ]);
});

test('a snack after midnight is the next day’s first food: the evening before keeps its own last food', () => {
  // The 12th: dinner 19:00. The 13th: a snack at 00:30 local, then breakfast 07:30 and dinner 19:00.
  const d12 = day(2);
  const d13 = day(1);
  const rows: EatenDay[] = [
    eaten(d12, '07:30', '19:00'),
    { date: d13, firstAt: at(d13, '00:30'), lastAt: at(d13, '19:00'), meals: 3, backfilled: 0 },
  ];
  const r = eatingWindow(TODAY, TZ, rows, countedOf(rows), []);
  const [a, b] = r.days;
  assert.equal(a.last, '7:00 pm', 'the 12th still ends at dinner');
  assert.equal(a.gapMin, 690);
  assert.equal(b.first, '12:30 am', 'the snack opens the 13th');
  assert.equal(b.firstMin, 30);
  assert.equal(b.gapMin, 1110);
});

test('a time stored on another local day than its diary day is a backfill, not a window', () => {
  // The diary day is the 12th but the first time falls on the 11th in Brisbane (23:30 local on the 11th is 13:30Z).
  const date = day(2);
  const row: EatenDay = { date, firstAt: at(day(3), '23:30'), lastAt: at(date, '19:00'), meals: 2, backfilled: 0 };
  const r = eatingWindow(TODAY, TZ, [row], [complete(date)], []);
  assert.deepEqual([r.days.length, r.backfilled], [0, 1]);
});

test('clock times are read in the person’s zone, whatever the phone’s', () => {
  // 21:00Z on the 12th is 07:00 on the 13th in Brisbane (UTC+10) but 10:00 in Auckland (UTC+13 in December).
  const date = day(1);
  const row: EatenDay = { date, firstAt: `${day(2)}T21:00:00Z`, lastAt: `${date}T09:00:00Z`, meals: 2, backfilled: 0 };
  const brisbane = eatingWindow(TODAY, TZ, [row], [complete(date)], []).days[0];
  assert.deepEqual([brisbane.first, brisbane.last, brisbane.firstMin], ['7:00 am', '7:00 pm', 420]);
  const auckland = eatingWindow(TODAY, 'Pacific/Auckland', [row], [complete(date)], []).days[0];
  assert.deepEqual([auckland.first, auckland.last], ['10:00 am', '10:00 pm'], 'the same instants read in the zone given');
});

test('a short history and an empty one say so and show nothing invented', () => {
  const none = eatingWindow(TODAY, TZ, [], [], []);
  assert.deepEqual(none.days, []);
  assert.deepEqual(coverageLines(none), ['0 of 30 days were marked complete; 0 days are shown.']);
  assert.deepEqual(cards(none).map((c) => c.lines), [['Not enough days yet: 0 of at least 5'], ['Not enough days yet: 0 of at least 5'], ['Not enough days yet: 0 of at least 5']]);
  const short = run(1, 2, '08:00', '18:00');
  const r = eatingWindow(TODAY, TZ, short, countedOf(short), []);
  assert.deepEqual(cards(r)[0].lines, ['Not enough days yet: 2 of at least 5']);
  assert.equal(r.days.length, 2);
});

test('a full history of 30 days is read whole and a duplicate day is counted once', () => {
  const rows = run(1, 30, '07:15', '19:45');
  const counted = [...countedOf(rows), complete(rows[0].date)];
  const r = eatingWindow(TODAY, TZ, [...rows, rows[0]], counted, []);
  assert.equal(r.complete, 30);
  assert.equal(r.days.length, 30);
  assert.deepEqual(cards(r)[0].lines[2], 'Median gap between them: 12 h 30 min (30 days)');
});

test('each day of the strip reads its date, both times, the gap and the meal count', () => {
  const rows = [eaten(day(1), '07:30', '19:10', 4)];
  const label = dayLabel(eatingWindow(TODAY, TZ, rows, countedOf(rows), []).days[0]);
  assert.equal(label, 'Sun, 13 Dec, other day: first food 7:30 am, last food 7:10 pm, 11 h 40 min between, 4 meals.');
  const lifting = dayLabel(eatingWindow(TODAY, TZ, rows, countedOf(rows), [rows[0].date]).days[0]);
  assert.match(lifting, /lifting day: first food 7:30 am/);
});

test('the read answers the route’s shape, is held in memory only and asks for 30 days', () => {
  assert.equal(eatingWindowSpec.path, '/api/trials/eating-window');
  assert.deepEqual(eatingWindowSpec.query, { days: '30' });
  assert.equal(eatingWindowSpec.cache(), false);
  assert.ok(eatingWindowSpec.schema.safeParse({ days: [{ date: '2026-12-01', firstAt: '2026-11-30T21:00:00Z', lastAt: '2026-12-01T09:00:00Z', meals: 3, backfilled: 0 }] }).success);
  assert.equal(eatingWindowSpec.schema.safeParse({ days: [{ date: '2026-12-01' }] }).success, false);
});

test('it is in the hub, off until switched on, and turning it off forgets only the shared counted days a last trial leaves', async () => {
  const trial = trialById('eating-window')!;
  assert.ok(trial);
  assert.equal(trial.screen, 'more-trial-eating-window');
  assert.ok(trial.sentence.endsWith('.') && trial.sentence.length > 40);
  assert.equal(defaultTrialState()['eating-window'].on, false);
  assert.equal(new Set(TRIALS.map((t) => t.screen)).size, TRIALS.length);
  const forgotten: { path: string }[][] = [];
  const resources = { forgetViews: async (views: { path: string }[]) => void forgotten.push(views) } as never;
  await forgetTrialViews(resources, 'eating-window', []);
  assert.deepEqual(forgotten.flat().map((v) => v.path), ['/api/nutrition/counted-days'], 'the meal times and lifting days are in memory, so only the counted days are saved');
  // Weekday versus weekend still on: it reads that view too, so nothing is forgotten.
  forgotten.length = 0;
  await forgetTrialViews(resources, 'eating-window', ['weekday-weekend']);
  assert.deepEqual(forgotten, []);
  assert.deepEqual(TRIAL_VIEWS['eating-window']().map((v) => v.path), ['/api/nutrition/counted-days']);
});

test('the screen reads through the gate, labels each card and the strip for TalkBack, and gives no advice or target', () => {
  const root = new URL('../src/features/trials/', import.meta.url);
  const screen = readFileSync(new URL('screens/EatingWindowTrialScreen.tsx', root), 'utf8');
  const strip = readFileSync(new URL('components/EatingWindowStrip.tsx', root), 'utf8');
  assert.equal([...screen.matchAll(/useTrialResource\(/g)].length, 3);
  assert.match(screen, /<TrialOff \/>/);
  assert.match(screen, /Couldn’t load/);
  assert.match(screen, /<GroupCard\b/);
  assert.match(strip, /accessible\s+accessibilityLabel=\{dayLabel\(d\)\}/);
  for (const source of [screen, strip, readFileSync(new URL('data/eating-window.ts', root), 'utf8')]) {
    assert.doesNotMatch(source, /you should|try to|recommend|aim for|fasting window of|best for you|worst|better|worse|healthy/i);
    assert.doesNotMatch(source, /colors\.(danger|warning|success)|tones\.(danger|warning)|variant="(danger|warning)"/);
    assert.doesNotMatch(source, /fetch\(|\.post\(|\.put\(/);
  }
});
