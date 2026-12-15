import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import {
  BIG_THREE,
  POINTS,
  bestOnOrBefore,
  bigThreeNames,
  bigThreeSeries,
  bodyweightAtOrBefore,
  estimatesByLift,
  maxLabel,
  maxText,
  pointLabel,
  pointsCountLine,
} from '../src/features/trials/data/big-three.ts';
import { dotsPoints } from '@trainingai/shared/health/dots';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { defaultTrialState } from '../src/features/trials/data/trial-state.ts';
import { trialById } from '../src/features/trials/registry.ts';

// Made-up numbers. Today is 12 Dec 2026.
const TODAY = '2026-12-12';
const rec = (exerciseName: string, estimated1rm: number, achievedAt: string) => ({ exerciseName, estimated1rm, achievedAt });
const src = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');
const records = [
  rec('Squat', 150, '2026-12-01T02:00:00Z'),
  rec('Bench Press', 100, '2026-11-20T02:00:00Z'),
  rec('Deadlift', 180, '2026-06-01T02:00:00Z'),
  rec('Front Squat', 400, '2026-12-01T02:00:00Z'),
  rec('Incline Bench Press', 400, '2026-12-01T02:00:00Z'),
];
const weights = [{ date: '2026-12-05', weightKg: 80 }, { date: '2026-06-10', weightKg: 85 }];

test('lifts are found by exact identity: a front squat or incline press is never a big-three lift', () => {
  assert.deepEqual(bigThreeNames(records), { squat: 'Squat', 'bench-press': 'Bench Press', deadlift: 'Deadlift' });
  assert.equal(bigThreeNames(records.slice(3)).squat, null);
});

test('the best estimate on a day is the highest on or before it, and a deload session carries none', () => {
  const est = estimatesByLift(
    [rec('Squat', 150, '2026-12-01T02:00:00Z')],
    { squat: [
      { date: '2026/10/01 10:00', estimated1rm: 140, isDeload: false },
      { date: '2026/09/01 10:00', estimated1rm: 999, isDeload: true },
      { date: '2026/08/01 10:00', estimated1rm: 0, isDeload: false },
    ] },
    null,
  );
  assert.equal(bestOnOrBefore(est.squat, '2026-09-30'), null);
  assert.equal(bestOnOrBefore(est.squat, '2026-10-15')?.oneRmKg, 140);
  assert.equal(bestOnOrBefore(est.squat, TODAY)?.oneRmKg, 150);
});

test('body weight is the reading on or before the day, within 90 days, and never a later one', () => {
  assert.equal(bodyweightAtOrBefore(weights, '2026-12-12'), 80);
  assert.equal(bodyweightAtOrBefore(weights, '2026-12-04'), null, 'the only earlier reading is over 90 days back');
  assert.equal(bodyweightAtOrBefore(weights, '2026-07-01'), 85);
  assert.equal(bodyweightAtOrBefore([{ date: '2026-12-13', weightKg: 79 }], TODAY), null, 'a later reading is not used');
  assert.equal(bodyweightAtOrBefore([{ date: '2026-12-01', weightKg: 0 }, { date: '2026-12-02', weightKg: null }], TODAY), null);
});

test('the series is total, body weight and DOTS from the published formula; points without all three lifts or a weigh-in are left out', () => {
  const series = bigThreeSeries(estimatesByLift(records, {}, null), weights, 'male', TODAY);
  const last = series[series.length - 1];
  assert.equal(last.day, TODAY);
  assert.equal(last.totalKg, 150 + 100 + 180);
  assert.equal(last.bodyweightKg, 80);
  assert.equal(last.dots, dotsPoints('male', 80, 430));
  // Bench was first set 20 Nov, so no earlier point has all three; none exceeds the 13 points.
  assert.ok(series.every((p) => p.day >= '2026-11-20'));
  assert.ok(series.length <= POINTS);
  assert.equal(bigThreeSeries(estimatesByLift(records, {}, null), weights, 'female', TODAY).at(-1)?.dots, dotsPoints('female', 80, 430));
});

test('fixtures: a full history, a short one and an empty one', () => {
  const full = BIG_THREE.flatMap((lift, i) =>
    Array.from({ length: 13 }, (_, k) => rec(['Squat', 'Bench Press', 'Deadlift'][i], 100 + k, `2025-12-${String(10 + k).padStart(2, '0')}T02:00:00Z`)),
  );
  const fullWeights = Array.from({ length: 13 }, (_, k) => ({ date: `2026-${String(1 + k > 12 ? 12 : 1 + k).padStart(2, '0')}-01`, weightKg: 80 }));
  const s = bigThreeSeries(estimatesByLift(full, {}, null), fullWeights, 'male', TODAY);
  assert.ok(s.length >= 10, `${s.length}`);
  assert.equal(pointsCountLine(s), `${s.length} of ${POINTS} points have all three lifts and a weigh-in.`);
  const short = bigThreeSeries(estimatesByLift(records, {}, null), weights, 'male', TODAY);
  assert.ok(short.length >= 1 && short.length < s.length);
  const none = bigThreeSeries(estimatesByLift([], {}, null), [], 'male', TODAY);
  assert.deepEqual(none, []);
  assert.equal(pointsCountLine(none), 'No month has all three lifts and a weigh-in yet.');
});

test('TalkBack reads each point with its label and count', () => {
  const p = bigThreeSeries(estimatesByLift(records, {}, null), weights, 'male', TODAY).at(-1)!;
  assert.match(pointLabel(p, TODAY), /^Today: total 430 kg, body weight 80 kg, \d+\.\d DOTS points$/);
});

test('it is registered, off by default, forgets only the shared year of rows, says estimated, and no friend surface reads it', () => {
  assert.equal(trialById('big-three-dots')?.screen, 'more-trial-big-three-dots');
  assert.equal(defaultTrialState()['big-three-dots'].on, false);
  assert.deepEqual(TRIAL_VIEWS['big-three-dots']().map((v) => v.path), ['/api/body-metadata']);
  assert.match(src('features/trials/data/big-three.ts'), /estimates from your logged sets, not tested lifts|estimated from your logged sets, not tested lifts/);
  assert.match(src('features/trials/screens/BigThreeDotsTrialScreen.tsx'), /useStrengthSex\(\)/);
  // No friend surface imports the module or the DOTS function (each folder read one level, no walk).
  for (const dir of ['features/social/data', 'features/social/screens', 'features/social/components']) {
    const root = new URL(`../src/${dir}/`, import.meta.url);
    if (!existsSync(root)) continue;
    for (const file of readdirSync(root)) {
      if (!/\.tsx?$/.test(file)) continue;
      assert.doesNotMatch(readFileSync(new URL(file, root), 'utf8'), /big-three|dotsPoints/, `${dir}/${file}`);
    }
  }
});

test('each max carries the day it was set, shown beside it and read to TalkBack (#4784)', () => {
  const p = bigThreeSeries(estimatesByLift(records, {}, null), weights, 'male', TODAY).at(-1)!;
  assert.deepEqual(p.bestDays, { squat: '2026-12-01', 'bench-press': '2026-11-20', deadlift: '2026-06-01' });
  assert.equal(maxText(p.bests.squat, p.bestDays.squat, p.day), '150 kg est., 1 Dec');
  assert.equal(maxText(p.bests.deadlift, p.bestDays.deadlift, p.day), '180 kg est., 1 June');
  // A best from another year carries its year, so an old max does not read as this year's.
  assert.equal(maxText(180, '2025-06-01', '2026-12-10'), '180 kg est., 1 June 2025');
  assert.equal(maxLabel('Deadlift', 180, '2025-06-01', '2026-12-10'), 'Deadlift, best estimated one-rep max 180 kg, set on 1 June 2025');
  assert.equal(maxLabel('Squat', 150, '2026-12-01', '2026-12-10'), 'Squat, best estimated one-rep max 150 kg, set on 1 Dec');
  // A session in the history that beats the record's date moves the day with the max.
  const later = estimatesByLift(records, { squat: [{ date: '2026/12/09 12:00', estimated1rm: 155, isDeload: false }] }, null);
  assert.equal(bigThreeSeries(later, weights, 'male', TODAY).at(-1)!.bestDays.squat, '2026-12-09');
  const screen = src('features/trials/screens/BigThreeDotsTrialScreen.tsx');
  assert.match(screen, /maxText\(latest\.bests\[lift\], latest\.bestDays\[lift\], latest\.day\)/);
  assert.match(screen, /maxLabel\(STRENGTH_STANDARDS\[lift\]\.label, latest\.bests\[lift\], latest\.bestDays\[lift\], latest\.day\)/);
});

test('the basis line says what is searched: the last 20 sessions and the record (#4784)', () => {
  assert.match(src('features/trials/data/big-three.ts'), /found in the lift’s last 20 sessions and its record/);
  assert.match(src('features/trials/data/big-three.ts'), /an older best that is neither in the last 20 sessions nor the record is not seen/);
});
