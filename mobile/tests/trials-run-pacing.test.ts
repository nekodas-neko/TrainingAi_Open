import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import {
  PACING_RUNS,
  differenceText,
  halvesFromSeries,
  halvesFromSplits,
  leftOutLines,
  pacingRunsSpec,
  runLine,
  runPacing,
  summary,
} from '../src/features/trials/data/run-pacing.ts';
import { raceRunsSpec } from '../src/features/trials/data/race-trial.ts';
import { TRIALS, trialById } from '../src/features/trials/registry.ts';
import { TRIAL_VIEWS, forgetTrialViews } from '../src/features/trials/data/trial-resources.ts';
import { defaultTrialState } from '../src/features/trials/data/trial-state.ts';

const TODAY = '2026-12-14';
const splitsOf = (...paces: number[]) => paces.map((paceSec, i) => ({ km: i + 1, paceSec }));
type Run = Parameters<typeof runPacing>[0][number];
const run = (daysAgo: number, paces: number[], extra: Partial<Run> = {}): Run => ({
  id: `run-${daysAgo}-${paces.length}`,
  date: shiftDateStr(TODAY, -daysAgo),
  activityType: 'run',
  distanceKm: paces.length + 0.3,
  splits: splitsOf(...paces),
  paceSeries: null,
  elevationGainM: 40,
  ...extra,
});

test('the halfway point falls inside the split that holds it, by the fraction of that kilometre before it', () => {
  // 3 km: halfway is 1.5 km. First half = 360 s + half of 300 s = 510 s over 1.5 km = 340; the second = 150 + 300 = 450 over 1.5 = 300.
  assert.deepEqual(halvesFromSplits(splitsOf(360, 300, 300)), { firstSec: 340, secondSec: 300 });
  // 7 km: halfway is 3.5 km, in the 4th split: first = (3 x 300 + 150) / 3.5 = 300; second = (150 + 3 x 280) / 3.5 = 990 / 3.5.
  const seven = halvesFromSplits(splitsOf(300, 300, 300, 300, 280, 280, 280)) as { firstSec: number; secondSec: number };
  assert.equal(seven.firstSec, 300);
  assert.ok(Math.abs(seven.secondSec - 990 / 3.5) < 1e-9);
  // An even count puts the halfway point on a boundary: 4 km each.
  assert.deepEqual(halvesFromSplits(splitsOf(310, 310, 310, 310, 290, 290, 290, 290)), { firstSec: 310, secondSec: 290 });
});

test('splits that cannot be read give nothing, and a glitch pace is implausible', () => {
  assert.equal(halvesFromSplits(null), null);
  assert.equal(halvesFromSplits(splitsOf(300, 300)), null, 'under 3 whole kilometres');
  assert.equal(halvesFromSplits([{ km: 1, paceSec: 300 }, { km: 3, paceSec: 300 }, { km: 4, paceSec: 300 }]), null, 'a missing kilometre');
  assert.equal(halvesFromSplits(splitsOf(300, 0, 300)), null);
  assert.equal(halvesFromSplits(splitsOf(300, 300, Number.NaN)), null);
  assert.equal(halvesFromSplits(splitsOf(300, 149, 300)), 'implausible', 'faster than the 2:30 limit');
  assert.deepEqual(halvesFromSplits(splitsOf(150, 300, 300, 300)), { firstSec: (150 + 300) / 2, secondSec: 300 }, '2:30 itself is allowed');
});

test('with no splits the same cut is made on the pace series, in moving time, a pause skipped', () => {
  // 30 s buckets: 12 at 300 s/km (1.2 km), a pause bucket, then 12 at 240 s/km (1.5 km): 2.7 km... use enough to pass 3 km.
  const bucket = (n: number, pace: number, from: number) => Array.from({ length: n }, (_, i) => ({ tSec: from + (i + 1) * 30, paceSec: pace }));
  const first = bucket(20, 300, 0); // 600 s, 2 km
  const pause = [{ tSec: 900, paceSec: 3600 }]; // 300 s of wall time at the pause value: no distance
  const second = bucket(20, 240, 900); // 600 s, 2.5 km
  const cut = halvesFromSeries([...first, ...pause, ...second]) as { firstSec: number; secondSec: number };
  // 4.5 km in all; halfway is 2.25 km: 2 km at 300, then 0.25 km at 240 = 600 + 60 s = 660 s over 2.25 km.
  assert.ok(Math.abs(cut.firstSec - 660 / 2.25) < 1e-9);
  assert.ok(Math.abs(cut.secondSec - (1200 - 660) / 2.25) < 1e-9);
  assert.equal(halvesFromSeries(bucket(10, 300, 0)), null, 'under 3 km');
  assert.equal(halvesFromSeries(null), null);
  assert.equal(halvesFromSeries([]), null);
  assert.equal(halvesFromSeries(bucket(30, 120, 0)), 'implausible');
});

test('each run: the two paces, the difference, the count and the median, with the elevation gain shown beside it', () => {
  const logs = [
    run(1, [300, 300, 300, 290, 290, 290]),      // 300 -> 290: 10 s faster
    run(3, [300, 300, 300, 310, 310, 310]),      // 5.0 -> 10 s slower
    run(5, [290, 290, 290, 280, 280, 280, 280, 280]), // 8 km: first 4 km: 290 x 3 + 280 -> 287.5, second 280
    run(7, [300, 300, 300, 300]),                // same both halves
    run(9, [300, 300, 300, 295, 295, 295], { elevationGainM: null }),
  ];
  const r = runPacing(logs, TODAY);
  assert.equal(r.considered, 5);
  assert.equal(r.runs.length, 5);
  assert.deepEqual([r.faster, r.slower, r.same], [3, 1, 1]);
  const [a, b, c, d, e] = r.runs;
  assert.deepEqual([a.firstSec, a.secondSec, a.diffSec], [300, 290, -10]);
  assert.deepEqual([b.firstSec, b.secondSec, b.diffSec], [300, 310, 10]);
  assert.deepEqual([c.firstSec, c.secondSec], [288, 280], '287.5 rounds to 288');
  assert.equal(c.diffSec, -8);
  assert.equal(d.diffSec, 0);
  assert.equal(e.elevationGainM, null);
  const s = summary(r);
  assert.deepEqual(s.lines, [
    'Faster in the second half: 3 of 5',
    'Slower in the second half: 1 of 5',
    'Same pace in both halves: 1 of 5',
    'Median first half: 5:00/km (5 runs)',
    'Median second half: 4:55/km (5 runs)',
    'Median difference: 5 s/km faster in the second half (5 runs)',
  ]);
  assert.equal(s.label, 'Your last 5 runs of 3 km or more. ' + s.lines.join('. ') + '.');
  const line = runLine(a);
  assert.equal(line.title, 'Sun, 13 Dec · 6.30 km');
  assert.deepEqual(line.lines, ['First half 5:00/km, second half 4:50/km', '10 s/km faster in the second half', 'Elevation gain 40 m']);
  assert.equal(line.label, 'Sun, 13 Dec · 6.30 km. First half 5:00/km, second half 4:50/km. 10 s/km faster in the second half. Elevation gain 40 m.');
  assert.deepEqual(runLine(e).lines[2], 'Elevation gain not recorded');
  assert.equal(differenceText(0), 'the same pace in both halves');
  assert.equal(differenceText(1234), '1,234 s/km slower in the second half');
});

test('a short history has counts but no median, and an empty one has nothing to count', () => {
  const r = runPacing([run(1, [300, 300, 300, 290]), run(2, [300, 300, 300, 310])], TODAY);
  assert.deepEqual(summary(r).lines, ['Faster in the second half: 1 of 2', 'Slower in the second half: 1 of 2', 'Medians: not enough runs yet: 2 of at least 5']);
  const none = runPacing([], TODAY);
  assert.deepEqual([none.considered, none.runs.length], [0, 0]);
  assert.deepEqual(summary(none).lines.slice(0, 2), ['Faster in the second half: 0 of 0', 'Slower in the second half: 0 of 0']);
});

test('only runs of 3 km or more in the 90 days count, the latest 20, newest first', () => {
  const many = Array.from({ length: 25 }, (_, i) => run(i + 1, [300, 300, 300, 290], { id: `r${i}` }));
  const logs: Run[] = [
    ...many,
    run(1, [300, 300], { distanceKm: 2.9, id: 'short' }),
    run(2, [300, 300, 300], { activityType: 'walk', id: 'walk' }),
    run(95, [300, 300, 300, 290], { id: 'old' }),
    run(0, [300, 300, 300, 290], { date: shiftDateStr(TODAY, 1), id: 'future' }),
  ];
  const r = runPacing(logs, TODAY);
  assert.equal(PACING_RUNS, 20);
  assert.equal(r.considered, 20);
  assert.equal(r.runs.length, 20);
  assert.equal(r.runs[0].key, 'r0');
  assert.equal(r.runs[19].key, 'r19');
  assert.ok(!r.runs.some((x) => ['short', 'walk', 'old', 'future'].includes(x.key)));
});

test('a run with a glitch pace, or with no pace saved, is left out and counted, and a series stands in for splits', () => {
  const glitch = run(1, [300, 120, 300, 290], { id: 'glitch' });
  const bare = run(2, [], { id: 'bare', splits: null, paceSeries: null, distanceKm: 3.5 });
  const twoKm = run(3, [], { id: 'two', splits: splitsOf(300, 300), paceSeries: null, distanceKm: 3.4 });
  const series = Array.from({ length: 40 }, (_, i) => ({ tSec: (i + 1) * 30, paceSec: i < 20 ? 300 : 280 }));
  const fromSeries = run(4, [], { id: 'series', splits: null, paceSeries: series, distanceKm: 4.3 });
  const r = runPacing([glitch, bare, twoKm, fromSeries, run(5, [300, 300, 300, 290])], TODAY);
  assert.equal(r.considered, 5);
  assert.deepEqual([r.implausible, r.noPace, r.runs.length, r.fromSplits], [1, 2, 2, 1]);
  assert.equal(r.runs.find((x) => x.key === 'series')?.source, 'series');
  assert.deepEqual(leftOutLines(r), [
    '1 run left out: a pace faster than 2:30/km, which a GPS glitch can leave.',
    '2 runs left out: no pace saved for each kilometre.',
  ]);
  assert.deepEqual(leftOutLines(runPacing([], TODAY)), []);
});

test('it reads the run list Race times reads, so there is no read of its own', () => {
  assert.equal(pacingRunsSpec, raceRunsSpec);
  assert.equal(pacingRunsSpec.path, '/api/activity-logs');
  assert.deepEqual(pacingRunsSpec.query, { days: '90' });
  const shape = pacingRunsSpec.schema.safeParse({
    activityLogs: [{ id: 'a', date: '2026-12-01', activityType: 'run', distanceKm: 5, splits: [{ km: 1, paceSec: 300 }], paceSeries: [{ tSec: 30, paceSec: 300 }], elevationGainM: 12 }],
  });
  assert.ok(shape.success, 'the list already carries splits, the pace series and the elevation gain');
});

test('it is in the hub, off until switched on, and turning it off forgets the runs only when no other run trial is on', async () => {
  const trial = trialById('run-pacing')!;
  assert.ok(trial);
  assert.equal(trial.screen, 'more-trial-run-pacing');
  assert.ok(trial.sentence.endsWith('.') && trial.sentence.length > 60);
  assert.equal(defaultTrialState()['run-pacing'].on, false);
  assert.equal(new Set(TRIALS.map((t) => t.screen)).size, TRIALS.length);
  const forgotten: { path: string; query?: Record<string, string> }[][] = [];
  const resources = { forgetViews: async (views: { path: string }[]) => void forgotten.push(views) } as never;
  await forgetTrialViews(resources, 'run-pacing', ['run-pacing']);
  assert.deepEqual(forgotten.flat().map((v) => [v.path, v.query]), [['/api/activity-logs', { days: '90' }]]);
  forgotten.length = 0;
  await forgetTrialViews(resources, 'run-pacing', ['race-times']);
  assert.deepEqual(forgotten, [], 'Race times still reads the 90 days, so the saved copy stays');
  assert.deepEqual(TRIAL_VIEWS['run-pacing']().map((v) => v.path), ['/api/activity-logs']);
});

test('the screen reads through the gate, labels each figure for TalkBack, names its states and gives no verdict', () => {
  const root = new URL('../src/features/trials/', import.meta.url);
  const screen = readFileSync(new URL('screens/RunPacingTrialScreen.tsx', root), 'utf8');
  assert.equal([...screen.matchAll(/useTrialResource\(/g)].length, 1);
  assert.match(screen, /<TrialOff \/>/);
  assert.match(screen, /Couldn’t load your runs/);
  assert.match(screen, /No run of 3 km or more yet/);
  assert.match(screen, /<GroupCard\b/);
  assert.match(screen, /accessible accessibilityLabel=\{line\.label\}/);
  for (const source of [screen, readFileSync(new URL('data/run-pacing.ts', root), 'utf8')]) {
    assert.doesNotMatch(source, /you should|try to|recommend|aim for|best for you|worst|better|worse|good run|bad run|negative split|positive split|fatigue|pacing well/i);
    assert.doesNotMatch(source, /colors\.(danger|warning|success)|tones\.(danger|warning)|variant="(danger|warning)"/);
    assert.doesNotMatch(source, /fetch\(|\.post\(|\.put\(|routePolyline|elevationProfile/);
  }
});
