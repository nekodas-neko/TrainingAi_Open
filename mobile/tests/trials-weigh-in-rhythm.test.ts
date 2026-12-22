import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { MIN_GROUP_N } from '@trainingai/shared/health/correlation';
import {
  againstAverage,
  dayBeforeLines,
  leftOutText,
  rhythmWindow,
  rhythmLiftsSpec,
  swingLines,
  weekdayLines,
  weighInRhythm,
} from '../src/features/trials/data/weigh-in-rhythm.ts';
import { TRIALS, trialById } from '../src/features/trials/registry.ts';
import { TRIAL_VIEWS, forgetTrialViews } from '../src/features/trials/data/trial-resources.ts';
import { defaultTrialState } from '../src/features/trials/data/trial-state.ts';

// 2026-12-16 is a Wednesday, so this week starts Monday 2026-12-14 and the window is 2026-10-19 to 2026-12-13.
const TODAY = '2026-12-16';
const { from, to } = rhythmWindow(TODAY);

test('the window is the 8 whole Monday-to-Sunday weeks before this one', () => {
  assert.deepEqual([from, to], ['2026-10-19', '2026-12-13']);
  assert.deepEqual(rhythmWindow('2026-12-14'), { from, to }, 'Monday and Sunday of one week share a window');
  assert.deepEqual(rhythmWindow('2026-12-20'), { from, to });
  assert.equal(rhythmWindow('2026-12-21').from, '2026-10-26');
});

/** Every day of the window weighed, 80 kg, with Mondays 0.6 kg above the week's others. */
function everyDay(adjust: (date: string, weekday: number) => number) {
  const rows: { date: string; weightKg: number }[] = [];
  for (let d = from, i = 0; d <= to; d = shiftDateStr(d, 1), i += 1) rows.push({ date: d, weightKg: 80 + adjust(d, i % 7) });
  return rows;
}

test('each weigh-in is its difference from the plain mean of its own week, by weekday, each with its count', () => {
  // Monday +0.6, the other six days 0: the week's mean is 80.0857..., so Monday is +0.514 and the rest -0.086.
  const r = weighInRhythm(TODAY, everyDay((_, wd) => (wd === 0 ? 0.6 : 0)), []);
  assert.equal(r.weighIns, 56);
  assert.equal(r.weeksLeftOut, 0);
  const monday = r.byWeekday[0];
  assert.equal(monday.group, 'Mondays');
  assert.equal(monday.days, 8);
  assert.ok(Math.abs(monday.metrics.diff.mean! - (0.6 - 0.6 / 7)) < 1e-9);
  assert.ok(Math.abs(r.byWeekday[3].metrics.diff.mean! - -0.6 / 7) < 1e-9);
  const lines = weekdayLines(r);
  assert.equal(lines.lines[0], 'Mondays: +0.5 kg against your weekly average (8 weigh-ins)');
  assert.equal(lines.lines[1], 'Tuesdays: −0.1 kg against your weekly average (8 weigh-ins)');
  assert.ok(lines.label.startsWith('By weekday, 56 weigh-ins.') && lines.label.includes('Mondays: +0.5 kg against your weekly average (8 weigh-ins)'));
});

test('a weekday under the floor reads "not enough weigh-ins" with its count and no number', () => {
  const rows = everyDay(() => 0).filter((row) => !(new Date(`${row.date}T00:00:00Z`).getUTCDay() === 1 && row.date > '2026-11-09'));
  const r = weighInRhythm(TODAY, rows, []);
  const monday = r.byWeekday[0];
  assert.deepEqual([monday.days, monday.enough, monday.metrics.diff.mean], [4, false, null]);
  assert.equal(weekdayLines(r).lines[0], 'Mondays: not enough weigh-ins yet: 4 of at least 5');
  assert.ok(MIN_GROUP_N > 4);
});

test('grouped by whether the day before was a lifting day', () => {
  // Lifting on every Sunday: Mondays follow a lifting day. Mondays +1 kg, other days 0.
  const lifts = [];
  for (let d = '2026-10-18'; d <= to; d = shiftDateStr(d, 7)) lifts.push({ date: d });
  const r = weighInRhythm(TODAY, everyDay((_, wd) => (wd === 0 ? 1 : 0)), lifts);
  const [after, rest] = r.byDayBefore;
  assert.deepEqual([after.group, after.days, rest.days], ['after a lifting day', 8, 48]);
  assert.ok(after.metrics.diff.mean! > 0.8 && rest.metrics.diff.mean! < 0);
  const lines = dayBeforeLines(r);
  assert.match(lines.lines[0], /^After a lifting day: \+0\.9 kg against your weekly average \(8 weigh-ins\)$/);
  assert.match(lines.lines[1], /^After a rest day: .* \(48 weigh-ins\)$/);
  // The day before the window's first day counts: a Sunday lift on 2026-10-18 makes Monday 2026-10-19 "after".
  assert.equal(weighInRhythm(TODAY, everyDay(() => 0), [{ date: '2026-10-18' }]).byDayBefore[0].days, 1);
});

test('a week with fewer than 3 weighed days is left out and counted; several weigh-ins in a day are one day', () => {
  const rows = everyDay(() => 0).filter((row) => row.date < '2026-12-07' || row.date === '2026-12-07' || row.date === '2026-12-08');
  const r = weighInRhythm(TODAY, rows, []);
  assert.equal(r.weeksLeftOut, 1);
  assert.equal(leftOutText(r), '1 week left out: fewer than 3 weighed days.');
  assert.equal(leftOutText(weighInRhythm(TODAY, everyDay(() => 0), [])), null);
  const twice = weighInRhythm(TODAY, [...everyDay(() => 0), { date: '2026-11-03', weightKg: 82 }], []);
  assert.equal(twice.weighIns, 56, 'two weigh-ins on one day are one weighed day');
  assert.equal(twice.byWeekday[1].days, 8);
});

test('days outside the window, and weights that are not numbers, are ignored', () => {
  const r = weighInRhythm(TODAY, [...everyDay(() => 0), { date: '2026-12-14', weightKg: 99 }, { date: '2026-10-18', weightKg: 99 }, { date: '2026-11-04', weightKg: null }, { date: '2026-11-05', weightKg: 0 }], []);
  assert.equal(r.weighIns, 56);
  assert.ok(r.byWeekday.every((g) => Math.abs(g.metrics.diff.mean!) < 1e-9));
});

test('the typical day-to-day swing is the median of the changes between consecutive weigh-ins, withheld under 5 pairs', () => {
  // Alternating 80.0 and 80.4: every pair changes by 0.4.
  const r = weighInRhythm(TODAY, everyDay((_, wd) => (wd % 2 === 0 ? 0 : 0.4)), []);
  assert.equal(r.swing.n, 55);
  assert.ok(Math.abs(r.swing.typicalKg! - 0.4) < 1e-9);
  const lines = swingLines(r.swing);
  assert.equal(lines.lines[0], 'Typical swing between one weigh-in and the next: 0.4 kg (55 pairs of days)');
  const few = weighInRhythm(TODAY, [{ date: '2026-12-08', weightKg: 80 }, { date: '2026-12-09', weightKg: 80.2 }, { date: '2026-12-10', weightKg: 80.1 }], []);
  assert.deepEqual([few.swing.n, few.swing.typicalKg], [2, null]);
  assert.equal(swingLines(few.swing).lines[0], 'Swing between one weigh-in and the next: not enough pairs of days yet: 2 of at least 5');
});

test('an empty history and a short one do not throw and show no figure', () => {
  const empty = weighInRhythm(TODAY, [], []);
  assert.deepEqual([empty.weighIns, empty.weeksLeftOut, empty.swing.n], [0, 0, 0]);
  assert.ok(empty.byWeekday.every((g) => !g.enough && g.metrics.diff.mean === null));
  const short = weighInRhythm(TODAY, [{ date: '2026-12-08', weightKg: 80 }], []);
  assert.equal(short.weeksLeftOut, 1);
});

test('the sign is in the words, and zero reads as no difference', () => {
  assert.equal(againstAverage(0.44), '+0.4 kg against your weekly average');
  assert.equal(againstAverage(-1.26), '−1.3 kg against your weekly average');
  assert.equal(againstAverage(0.02), 'the same as your weekly average');
});

test('it reads the year of body rows and the lifting sessions, the second held in memory only', () => {
  assert.equal(rhythmLiftsSpec.path, '/api/trials/lifting-sessions');
  assert.equal(rhythmLiftsSpec.query.days, '180', 'the shared read; the trial cuts 70 days from it');
  assert.equal(rhythmLiftsSpec.cache(), false);
});

test('it is in the hub, off until switched on, and forgets only the year of body rows when no other trial reads them', async () => {
  const trial = trialById('weigh-in-rhythm')!;
  assert.ok(trial);
  assert.equal(trial.screen, 'more-trial-weigh-in-rhythm');
  assert.ok(trial.sentence.endsWith('.') && trial.sentence.length > 60 && trial.sentence.length < 110);
  assert.equal(defaultTrialState()['weigh-in-rhythm'].on, false);
  assert.equal(new Set(TRIALS.map((t) => t.screen)).size, TRIALS.length);
  const forgotten: { path: string }[][] = [];
  const resources = { forgetViews: async (views: { path: string }[]) => void forgotten.push(views) } as never;
  await forgetTrialViews(resources, 'weigh-in-rhythm', ['weigh-in-rhythm']);
  assert.deepEqual(forgotten.flat().map((v) => v.path), ['/api/body-metadata']);
  forgotten.length = 0;
  await forgetTrialViews(resources, 'weigh-in-rhythm', ['tape-measurements']);
  assert.deepEqual(forgotten, [], 'Tape measurements still reads the year of rows, so the saved copy stays');
  assert.deepEqual(TRIAL_VIEWS['weigh-in-rhythm']().map((v) => v.path), ['/api/body-metadata']);
});

test('the screen reads through the gate, reads each figure with its count to TalkBack, and gives no advice', () => {
  const root = new URL('../src/features/trials/', import.meta.url);
  const screen = readFileSync(new URL('screens/WeighInRhythmTrialScreen.tsx', root), 'utf8');
  assert.equal([...screen.matchAll(/useTrialResource\(/g)].length, 2);
  assert.match(screen, /<TrialOff \/>/);
  assert.match(screen, /Couldn’t load your weigh-ins/);
  assert.match(screen, /<GroupCard\b/);
  const data = readFileSync(new URL('data/weigh-in-rhythm.ts', root), 'utf8');
  for (const source of [screen, data]) {
    assert.doesNotMatch(source, /fetch\(|\.post\(|\.put\(|you should|try to|recommend|aim for|better|worse|bloat|water retention/i);
    assert.doesNotMatch(source, /colors\.(danger|warning|success)|tones\.(danger|warning)/);
  }
  assert.doesNotMatch(data, /ewma|smooth|moving average/i, 'no second smoother');
  assert.match(data, /\bmean\b/);
});
