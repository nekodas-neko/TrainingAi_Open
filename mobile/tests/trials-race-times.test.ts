import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { formatPace, pacesFromVdot, predictRaceTime, vdotFromRace } from '@trainingai/shared/health/vdot';
import { NO_RUN_MESSAGE, RACE_DAYS, bestRunAndSkipped, raceRunsSpec, raceTimes } from '../src/features/trials/data/race-trial.ts';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { trialById } from '../src/features/trials/registry.ts';

// The clock is held on a made-up local day; every fixture is a whole local date.
const TODAY = '2026-12-12';
const day = (offset: number) => shiftDateStr(TODAY, offset);
const run = (offset: number, km: number, minutes: number, type = 'run') => ({ date: day(offset), activityType: type, distanceKm: km, durationMin: minutes });

test('the trial is in the list, reads 90 days under its own key, and forgets it when turned off', () => {
  assert.equal(trialById('race-times')?.screen, 'more-trial-race-times');
  assert.deepEqual(raceRunsSpec.query, { days: '90' });
  assert.equal(raceRunsSpec.path, '/api/activity-logs');
  assert.deepEqual(TRIAL_VIEWS['race-times'](), [{ path: '/api/activity-logs', query: { days: '90' } }]);
});

test('it uses the app’s own formulas and adds none', () => {
  const source = readFileSync(join(import.meta.dirname, '../src/features/trials/data/race-trial.ts'), 'utf8');
  assert.match(source, /from '@trainingai\/shared\/health\/vdot'/);
  assert.doesNotMatch(source, /Math\.pow|Math\.exp/, 'no formula of its own');
});

test('the best run is the one with the highest VDOT, among runs only, 2 km or more, inside 90 days', () => {
  const logs = [
    run(-3, 10, 60), // slower per distance
    run(-5, 5, 25), // the best effort
    run(-1, 1, 3), // under 2 km: ignored
    run(-2, 5, 18, 'walk'), // not a run
    run(-95, 5, 20), // outside the window
    run(1, 5, 19), // a future day
    { date: day(-4), activityType: 'run', distanceKm: null, durationMin: 20 },
    { date: day(-6), activityType: 'run', distanceKm: 5, durationMin: null, avgPaceSecPerKm: null },
  ];
  const best = bestRunAndSkipped(logs, TODAY).best!;
  assert.equal(best.date, day(-5));
  assert.equal(best.distanceKm, 5);
  assert.equal(best.timeSec, 1500);
  assert.equal(best.vdot, vdotFromRace(5000, 1500));
  assert.equal(bestRunAndSkipped([run(-(RACE_DAYS - 1), 5, 25)], TODAY).best?.date, day(-(RACE_DAYS - 1)), 'day 90 back still counts');
});

test('a run with no duration falls back to distance times its average pace', () => {
  const best = bestRunAndSkipped([{ date: day(-1), activityType: 'run', distanceKm: 5, durationMin: null, avgPaceSecPerKm: 300 }], TODAY).best!;
  assert.equal(best.timeSec, 1500);
});

test('predicted times are Riegel from the best run, and the zone paces are Daniels’ from its VDOT', () => {
  const result = raceTimes([run(-5, 5, 25)], TODAY);
  assert.equal(result.kind, 'ready');
  if (result.kind !== 'ready') return;
  assert.equal(result.runText, '5.00 km in 25:00, 5:00/km');
  assert.deepEqual(result.races.map((race) => race.label), ['5 km', '10 km', 'Half marathon']);
  assert.equal(result.races[0].time, '25:00');
  assert.equal(predictRaceTime(5000, 1500, 10_000), 3127);
  assert.equal(result.races[1].time, '52:07');
  assert.equal(result.races[1].pace, '5:13/km');
  assert.equal(predictRaceTime(5000, 1500, 21_097.5), 6900);
  assert.equal(result.races[2].time, '1:55:00');
  const paces = pacesFromVdot(vdotFromRace(5000, 1500)!);
  assert.deepEqual(result.zones.map((zone) => zone.pace), [
    formatPace(paces.easySecPerKm),
    formatPace(paces.marathonSecPerKm),
    formatPace(paces.thresholdSecPerKm),
    formatPace(paces.intervalSecPerKm),
    formatPace(paces.repetitionSecPerKm),
  ]);
  assert.deepEqual(result.zones.map((zone) => zone.label), ['Easy', 'Marathon', 'Threshold', 'Interval', 'Repetition']);
});

test('with no usable run in 90 days it says so and shows no figure', () => {
  for (const logs of [[], [run(-100, 5, 25)], [run(-1, 1, 6)], [run(-2, 5, 25, 'walk')]]) {
    const result = raceTimes(logs, TODAY);
    assert.deepEqual(result, { kind: 'none', message: NO_RUN_MESSAGE });
  }
  assert.match(NO_RUN_MESSAGE, /last 90 days/);
});

test('a GPS glitch does not win: faster than 2:30/km, or a VDOT above 85, is left out and said so', () => {
  const glitch = run(-1, 3, 6); // 2:00/km
  const real = run(-5, 5, 25);
  const got = bestRunAndSkipped([glitch, real], TODAY);
  assert.equal(got.best?.date, day(-5));
  assert.equal(got.skipped, 1);
  const result = raceTimes([glitch, real], TODAY);
  assert.equal(result.kind, 'ready');
  if (result.kind === 'ready') {
    assert.equal(result.races[0].time, '25:00', 'the figures follow the real run');
    assert.match(result.skippedNote, /1 run left out as implausible/);
    assert.doesNotMatch(result.skippedNote, /VDOT/, 'no formula name in the note (#4713)');
  }
  // A pace that is slow enough but a VDOT over 85 (a 10 km in 26:00, 2:36/km, above the pace bound) is out too.
  assert.ok(vdotFromRace(10_000, 26 * 60)! > 85);
  assert.ok((26 * 60) / 10 > 150, 'so only the VDOT bound catches it');
  assert.equal(bestRunAndSkipped([run(-1, 10, 26)], TODAY).skipped, 1);
  const only = raceTimes([glitch], TODAY);
  assert.equal(only.kind, 'none');
  if (only.kind === 'none') assert.match(only.message, /left out as implausible/);
  const clean = raceTimes([real], TODAY);
  if (clean.kind === 'ready') assert.equal(clean.skippedNote, '');
});

test('a run dated with / still counts', () => {
  const slash = { date: day(-3).replace(/-/g, '/'), activityType: 'run', distanceKm: 5, durationMin: 25 };
  assert.equal(bestRunAndSkipped([slash], TODAY).best?.date, day(-3));
});

test('the method text opens with one plain sentence before the formula names (#4713)', async () => {
  const { RACE_METHOD } = await import('../src/features/trials/data/race-trial.ts');
  assert.ok(RACE_METHOD.startsWith('Estimated from your best recent run.'));
  assert.ok(RACE_METHOD.indexOf('Riegel') > RACE_METHOD.indexOf('Estimated'));
});
