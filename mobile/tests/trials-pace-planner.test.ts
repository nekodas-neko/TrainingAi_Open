import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import {
  PLANNER_KEY,
  distanceFromInput,
  emptyPlanner,
  givenFromInput,
  parsePlanner,
  plan,
  readPlanner,
  reference,
  referenceRuns,
  savePlanner,
} from '../src/features/trials/data/pace-planner.ts';
import { TRIAL_VIEWS, forgetTrialViews } from '../src/features/trials/data/trial-resources.ts';
import { switchOffNoteFor } from '../src/features/trials/data/trial-switch.ts';
import { TRIALS } from '../src/features/trials/registry.ts';
import { sqliteFixture } from './storage-fixture.ts';

const TODAY = '2026-12-16';
const run = (date: string, km: number | null, min: number | null, extra: Record<string, unknown> = {}) => ({ date, activityType: 'run', distanceKm: km, durationMin: min, ...extra });

test('distance and goal time give pace, speed and per-mile pace, in kilometres and in miles', () => {
  const km = plan('10', 'time', '52:00', 'km');
  assert.ok(km && 'figures' in km);
  assert.equal(Math.round(km.figures.paceSecPerKm), 312);
  assert.equal(Math.round(km.figures.timeSec), 3120);
  // 6.2 miles is 9.98 km; the same goal time is a pace per mile of about 8:22, the figure per km is the same plan.
  const mi = plan('6.21371', 'time', '52:00', 'mi');
  assert.ok(mi && 'figures' in mi);
  assert.ok(Math.abs(mi.figures.distanceKm - 10) < 0.001);
  // A pace typed per mile is converted to the per-kilometre one the plan holds.
  const perMile = plan('10', 'pace', '8:22', 'mi');
  assert.ok(perMile && 'figures' in perMile);
  assert.ok(Math.abs(perMile.figures.paceSecPerKm - 502 / 1.609344) < 0.01);
  const speed = plan('10', 'speed', '11.5', 'km');
  assert.ok(speed && 'figures' in speed);
  assert.equal(Math.round(speed.figures.paceSecPerKm), 313);
});

test('nothing typed is no result, and nonsense says why in plain words', () => {
  assert.equal(plan('', 'time', '52:00', 'km'), null);
  assert.equal(plan('10', 'time', '', 'km'), null);
  for (const [d, k, v] of [
    ['abc', 'time', '52:00'],
    ['0', 'time', '52:00'],
    ['-3', 'time', '52:00'],
    ['101', 'time', '52:00'],
    ['10', 'time', '5:99'],
    ['10', 'pace', 'fast'],
    ['10', 'speed', '0'],
    ['10', 'speed', 'abc'],
    ['10', 'time', '0:05'],
    ['10', 'speed', '90'],
  ] as const) {
    const result = plan(d, k, v, 'km');
    assert.ok(result && 'error' in result, `${d} ${k} ${v}`);
    assert.ok(result.error.length > 10 && result.error.endsWith('.'));
  }
  assert.match(String((distanceFromInput('3', 'mi') as { error?: string }).error ?? ''), /^$/, 'three miles is a distance');
  assert.match((distanceFromInput('200', 'mi') as { error: string }).error, /0\.06 to 62 miles/);
  assert.match((givenFromInput('time', 'x', 'km') as { error: string }).error, /52:00/);
  assert.match((givenFromInput('pace', 'x', 'mi') as { error: string }).error, /per mile as 5:12/);
});

test('reference: the last 3 runs of about the distance, newest first, with zone paces', () => {
  const logs = [
    run('2026-12-14', 10.2, 54), // 5:18
    run('2026-12-10', 9.8, 52),
    run('2026-12-05', 10.4, 56),
    run('2026-11-20', 10.0, 50), // older than the last three, left out
    run('2026-12-12', 5.0, 25), // not about 10 km
    run('2026-12-13', 10, 60, { activityType: 'walk' }),
    run('2026-12-11', 10, 10), // 1:00 a km is a GPS glitch
    run('2026-12-15', null, 30),
    run('2025-01-01', 10, 55), // outside 90 days
  ];
  const ref = reference(logs, 10, TODAY);
  assert.deepEqual(ref.runs.map((r) => r.date), ['2026-12-14', '2026-12-10', '2026-12-05']);
  assert.equal(ref.runs[0].text, '14 Dec, 10.2 km, 5:18/km');
  assert.equal(ref.zones.length, 5);
  assert.match(ref.zonesText, /^Zone paces: Easy \d:\d\d\/km, Marathon/);
  assert.equal(ref.label, `${ref.runsText} ${ref.zonesText}`, 'TalkBack hears both');
  assert.doesNotMatch(ref.label.toLowerCase(), /should|aim|try to|good|bad/);
});

test('reference: a short history says how few, an empty one says none', () => {
  const short = reference([run('2026-12-14', 10, 55)], 10, TODAY);
  assert.match(short.runsText, /^Your last run of about that length: 14 Dec, 10\.0 km, 5:30\/km\.$/);
  const empty = reference([], 10, TODAY);
  assert.equal(empty.runsText, 'No run of about 10.0 km in the last 90 days.');
  assert.equal(empty.zonesText, 'No zone paces: no run of 2 km or more in the last 90 days.');
  assert.deepEqual(empty.zones, []);
  const slowOnly = reference([run('2026-12-14', 5, 10)], 5, TODAY);
  assert.deepEqual(slowOnly.runs, [], 'only a glitch pace: nothing to compare');
  // a run with a pace and no duration still counts
  assert.equal(referenceRuns([{ date: '2026-12-14', activityType: 'run', distanceKm: 10, avgPaceSecPerKm: 330 }], 10, TODAY).length, 1);
});

test('only the last distance is kept: per account, damaged values dropped, and it stays when the Trial is off', async (t) => {
  assert.deepEqual(parsePlanner(null), emptyPlanner());
  assert.deepEqual(parsePlanner('nonsense'), emptyPlanner());
  assert.deepEqual(parsePlanner('[3]'), emptyPlanner());
  assert.deepEqual(parsePlanner(JSON.stringify({ distanceKm: -4 })), emptyPlanner());
  assert.deepEqual(parsePlanner(JSON.stringify({ distanceKm: 5000 })), emptyPlanner());
  assert.deepEqual(parsePlanner(JSON.stringify({ distanceKm: 12.5, goalTime: '52:00' })), { distanceKm: 12.5 }, 'nothing else survives a read');
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const store = await createLocalStorage(db.database);
  const one = store.account('https://example.com', 'one');
  const two = store.account('https://example.com', 'two');
  await savePlanner(one, { distanceKm: 10 });
  assert.deepEqual(await readPlanner(one), { distanceKm: 10 });
  assert.deepEqual(await readPlanner(two), emptyPlanner());
  await forgetTrialViews(null, 'pace-planner');
  assert.deepEqual(await readPlanner(one), { distanceKm: 10 });
  assert.notEqual(await one.get(PLANNER_KEY), null);
  assert.deepEqual(Object.keys(JSON.parse((await one.get(PLANNER_KEY))!)), ['distanceKm'], 'only the distance is stored');
  assert.match(switchOffNoteFor('pace-planner'), /keeps your last distance/);
});

test('turning it off forgets the 90 days of runs it read and nothing it typed', () => {
  const views = TRIAL_VIEWS['pace-planner']();
  assert.equal(views.length, 1);
  assert.equal(views[0].path, '/api/activity-logs');
  assert.deepEqual(views[0].query, { days: '90' });
});

test('the Trial is in the hub with a sentence, reads through the gate, and sends nothing', () => {
  const trial = TRIALS.find((entry) => entry.id === 'pace-planner');
  assert.ok(trial);
  assert.equal(trial.screen, 'more-trial-pace-planner');
  assert.ok(trial.sentence.endsWith('.'));
  const source = readFileSync(new URL('../src/features/trials/screens/PacePlannerTrialScreen.tsx', import.meta.url), 'utf8');
  assert.match(source, /useTrialGate\('pace-planner'/);
  assert.match(source, /useTrialResource\(raceRunsSpec, gate\)/);
  assert.doesNotMatch(source, /\.post\(|\.put\(|fetch\(/);
  assert.match(source, /accessibilityLabel=\{`\$\{readoutText\(figures\)\}/, 'the plan is read as one');
  assert.match(source, /accessibilityLabel=\{`\$\{name\}: \$\{pace\}/, 'each split row has its label');
});
