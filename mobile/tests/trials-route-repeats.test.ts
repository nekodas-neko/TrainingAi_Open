import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { encodeRoute } from '@trainingai/shared/activity/route-encoding';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { groupSummary, groupTitle, leftOutLines, repeatLine, routeRepeats, routeRepeatsSpec } from '../src/features/trials/data/route-repeats.ts';
import { raceRunsSpec } from '../src/features/trials/data/race-trial.ts';
import { TRIALS, trialById } from '../src/features/trials/registry.ts';
import { TRIAL_VIEWS, forgetTrialViews } from '../src/features/trials/data/trial-resources.ts';
import { defaultTrialState } from '../src/features/trials/data/trial-state.ts';

const TODAY = '2026-12-14';
// Made-up coordinates and numbers only.
const M_PER_DEG = 111_195;
const pt = (x: number, y: number) => ({ lat: -27.47 + y / M_PER_DEG, lng: 153.02 + x / (M_PER_DEG * Math.cos((-27.47 * Math.PI) / 180)) });
const road = (dx = 0) => encodeRoute([pt(dx, 0), pt(2500 + dx, 100), pt(5000 + dx, 0)]);
type Run = Parameters<typeof routeRepeats>[0][number];
const run = (daysAgo: number, extra: Partial<Run> = {}): Run => ({
  id: `run-${daysAgo}`,
  date: shiftDateStr(TODAY, -daysAgo),
  activityType: 'run',
  distanceKm: 5,
  avgPaceSecPerKm: 330,
  avgHr: 150,
  routePolyline: road(),
  ...extra,
});

test('repeats of one route are listed oldest first, with the fastest and the latest marked and a summary line', () => {
  const r = routeRepeats([run(2, { avgPaceSecPerKm: 318 }), run(30, { avgPaceSecPerKm: 341 }), run(16, { avgPaceSecPerKm: 305, routePolyline: road(40) })], TODAY);
  assert.equal(r.groups.length, 1);
  const [g] = r.groups;
  assert.deepEqual(g.runs.map((x) => x.key), ['run-30', 'run-16', 'run-2']);
  assert.deepEqual(g.runs.map((x) => [x.fastest, x.latest]), [[false, false], [true, false], [false, true]]);
  assert.equal(g.summary, '3 runs: 5:41/km to 5:18/km');
  assert.equal(groupTitle(g).title, 'About 5.00 km');
  assert.match(groupTitle(g).label, /3 runs: 5:41\/km to 5:18\/km/);
});

test('each run reads with its date, pace, heart rate and mark as one TalkBack label', () => {
  const [g] = routeRepeats([run(20), run(3, { avgPaceSecPerKm: 300, avgHr: 161 })], TODAY).groups;
  const line = repeatLine(g.runs[1]);
  assert.deepEqual(line.lines, ['Pace 5:00/km', 'Average heart rate 161 bpm', 'Fastest and Latest']);
  assert.ok(line.label.includes('Pace 5:00/km') && line.label.includes('Average heart rate 161 bpm'));
  const noHr = repeatLine(routeRepeats([run(20), run(3, { avgHr: null, avgPaceSecPerKm: null, durationMin: null })], TODAY).groups[0].runs[1]);
  assert.deepEqual(noHr.lines.slice(0, 2), ['Pace not saved', 'Average heart rate not saved']);
});

test('pace falls back to duration over distance, and a glitch pace is not shown or ranked', () => {
  const [g] = routeRepeats([run(9, { avgPaceSecPerKm: null, durationMin: 27.5 }), run(5, { avgPaceSecPerKm: 90 })], TODAY).groups;
  assert.equal(g.runs[0].paceSec, 330);
  assert.equal(g.runs[1].paceSec, null);
  assert.equal(g.runs[0].fastest, true);
  assert.equal(g.summary, '2 runs', 'no range when an end has no pace');
});

test('a single run shows no group; runs with no route are left out and counted; other activities and old runs are ignored', () => {
  const single = routeRepeats([run(4)], TODAY);
  assert.deepEqual([single.groups.length, single.alone, single.leftOut, single.considered], [0, 1, 0, 1]);
  const mixed = routeRepeats(
    [run(4), run(8), run(6, { routePolyline: null }), run(7, { routePolyline: '' }), run(9, { activityType: 'walk' }), run(120), run(1, { date: shiftDateStr(TODAY, 1) })],
    TODAY,
  );
  assert.equal(mixed.considered, 4);
  assert.equal(mixed.groups.length, 1);
  assert.equal(mixed.leftOut, 2);
  assert.deepEqual(leftOutLines(mixed), ['2 runs left out: no saved route or distance.']);
  assert.deepEqual(leftOutLines(routeRepeats([], TODAY)), []);
  assert.equal(groupSummary([]), '0 runs');
});

test('the same start with a different distance is kept apart', () => {
  const r = routeRepeats([run(4), run(8, { distanceKm: 6.2 })], TODAY);
  assert.deepEqual([r.groups.length, r.alone], [0, 2]);
});

test('it reads the run list Race times reads, which already carries each run’s route', () => {
  assert.equal(routeRepeatsSpec, raceRunsSpec);
  const shape = routeRepeatsSpec.schema.safeParse({ activityLogs: [{ id: 'a', date: '2026-12-01', activityType: 'run', distanceKm: 5, routePolyline: road() }] });
  assert.ok(shape.success && shape.data.activityLogs[0].routePolyline === road());
});

test('it is in the hub, off until switched on, and forgets the runs only when no other run trial is on', async () => {
  const trial = trialById('route-repeats')!;
  assert.ok(trial);
  assert.equal(trial.screen, 'more-trial-route-repeats');
  assert.ok(trial.sentence.endsWith('.') && trial.sentence.length > 60 && trial.sentence.length < 110);
  assert.equal(defaultTrialState()['route-repeats'].on, false);
  assert.equal(new Set(TRIALS.map((t) => t.screen)).size, TRIALS.length);
  const forgotten: { path: string }[][] = [];
  const resources = { forgetViews: async (views: { path: string }[]) => void forgotten.push(views) } as never;
  await forgetTrialViews(resources, 'route-repeats', ['route-repeats']);
  assert.deepEqual(forgotten.flat().map((v) => v.path), ['/api/activity-logs']);
  forgotten.length = 0;
  await forgetTrialViews(resources, 'route-repeats', ['run-pacing']);
  assert.deepEqual(forgotten, [], 'Run pacing still reads the 90 days, so the saved copy stays');
  assert.deepEqual(TRIAL_VIEWS['route-repeats']().map((v) => v.path), ['/api/activity-logs']);
});

test('the screen reads through the gate, labels each figure, draws no map and sends nothing', () => {
  const root = new URL('../src/features/trials/', import.meta.url);
  const screen = readFileSync(new URL('screens/RouteRepeatsTrialScreen.tsx', root), 'utf8');
  assert.equal([...screen.matchAll(/useTrialResource\(/g)].length, 1);
  assert.match(screen, /<TrialOff \/>/);
  assert.match(screen, /Couldn’t load your runs/);
  assert.match(screen, /accessible accessibilityLabel=\{line\.label\}/);
  assert.match(screen, /accessible accessibilityLabel=\{head\.label\}/);
  const data = readFileSync(new URL('data/route-repeats.ts', root), 'utf8');
  for (const source of [screen, data]) {
    assert.doesNotMatch(source, /fetch\(|\.post\(|\.put\(|storage|setItem|MapView|<Polyline|<Svg/);
    assert.doesNotMatch(source, /you should|try to|recommend|aim for|best for you|worse|good run|bad run/i);
  }
});
