import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { activityHistorySpec } from '../src/features/health/data/models.ts';
import { BEST_EFFORT_DAYS, bestEffortRunsSpec, ladder } from '../src/features/trials/data/best-efforts.ts';
import { raceRunsSpec } from '../src/features/trials/data/race-trial.ts';
import { TRIAL_VIEWS, forgetTrialViews } from '../src/features/trials/data/trial-resources.ts';
import { defaultTrialState } from '../src/features/trials/data/trial-state.ts';
import { trialById } from '../src/features/trials/registry.ts';

const TODAY = '2026-12-12';
const day = (offset: number) => shiftDateStr(TODAY, offset);
const run = (offset: number, efforts: Record<string, number> | null, km: number | null = 8, type = 'run') => ({
  date: day(offset),
  activityType: type,
  distanceKm: km,
  bestEfforts: efforts ?? undefined,
});
const src = (path: string) => readFileSync(new URL(`../src/features/trials/${path}`, import.meta.url), 'utf8');

test('the trial is in the hub, off until switched on, and reads the same 90 days Race times reads', () => {
  const trial = trialById('best-efforts')!;
  assert.equal(trial.screen, 'more-trial-best-efforts');
  assert.ok(trial.sentence.endsWith('.'));
  assert.equal(defaultTrialState()['best-efforts'].on, false);
  assert.equal(bestEffortRunsSpec, raceRunsSpec, 'one saved view, not a second read of the same runs');
  assert.deepEqual(bestEffortRunsSpec.query, { days: '90' });
  assert.equal(BEST_EFFORT_DAYS, 90);
});

test('switching it off forgets its saved runs, unless Race times is still on and reads them', async () => {
  assert.deepEqual(TRIAL_VIEWS['best-efforts'](), [{ path: '/api/activity-logs', query: { days: '90' } }]);
  const forgotten: unknown[][] = [];
  const resources = { forgetViews: async (views: unknown[]) => void forgotten.push(views) } as never;
  await forgetTrialViews(resources, 'best-efforts', ['best-efforts']);
  assert.equal(forgotten.length, 1, 'removed when nothing else reads it');
  await forgetTrialViews(resources, 'best-efforts', ['best-efforts', 'race-times']);
  assert.equal(forgotten.length, 1, 'kept while Race times is on');
});

test('the best effort field survives the activity-log schema, so the phone can read it', () => {
  const parsed = activityHistorySpec.schema.parse({
    activityLogs: [{ id: 'a', date: day(-1), activityType: 'run', bestEfforts: { '1km': 250, '5km': 1300 } }],
  });
  assert.deepEqual((parsed.activityLogs[0] as { bestEfforts?: unknown }).bestEfforts, { '1km': 250, '5km': 1300 });
});

test('a full history: bests as they were set, the best with its date and run, and a new best this month', () => {
  const logs = [
    run(-80, { '1km': 300, '5km': 1650 }, 6),
    run(-60, { '1km': 290, '5km': 1700 }, 5.2), // 5 km slower: not a new best
    run(-40, { '1km': 280, '5km': 1600 }, 10),
    run(-1, { '1km': 270 }, 7.5), // this month, beats 280
    run(-3, null, 4), // no route, no effort
    run(-2, { '1km': 200, '5km': 900 }, 5, 'walk'), // not a run
  ];
  const [one, five] = ladder(logs, TODAY);
  assert.equal(one.label, '1 km');
  assert.equal(one.efforts, 4);
  assert.deepEqual(one.steps.map((s) => s.timeSec), [300, 290, 280, 270]);
  assert.equal(one.best?.text, '4:30 · 11 Dec · 7.50 km run');
  assert.equal(one.newThisMonth, true);
  assert.ok(one.lines.includes('New best this month'));
  assert.equal(one.count, '4 runs with a 1 km effort in the last 90 days');
  assert.equal(five.efforts, 3);
  assert.deepEqual(five.steps.map((s) => s.timeSec), [1650, 1600]);
  assert.equal(five.newThisMonth, false, 'the 5 km best is from October');
  assert.equal(five.best?.text, '26:40 · 2 Nov · 10.0 km run');
  assert.equal(five.lines.includes('New best this month'), false);
});

test('a short history says what it has: one effort is a best but not a new one', () => {
  const [one, five] = ladder([run(-2, { '1km': 255 })], TODAY);
  assert.equal(one.efforts, 1);
  assert.equal(one.best?.timeSec, 255);
  assert.equal(one.newThisMonth, false, 'nothing earlier to beat');
  assert.equal(one.steps.length, 1);
  assert.deepEqual(one.lines, ['Best: 4:15 · 10 Dec · 8.00 km run']);
  assert.equal(five.best, null);
  assert.deepEqual(five.lines, ['No 5 km effort recorded in the last 90 days']);
  assert.match(five.spoken, /None recorded/);
});

test('an empty history has no best on either rung', () => {
  for (const rung of ladder([], TODAY)) {
    assert.equal(rung.efforts, 0);
    assert.equal(rung.best, null);
    assert.equal(rung.newThisMonth, false);
  }
});

test('only whole local days inside the window count, and an impossible effort is left out', () => {
  const logs = [
    run(-(BEST_EFFORT_DAYS - 1), { '1km': 300 }), // the 90th day still counts
    run(-BEST_EFFORT_DAYS, { '1km': 200 }), // one day too old
    run(1, { '1km': 210 }), // a future day
    run(-5, { '1km': 100 }), // 1:40 a km: a GPS glitch
    run(-6, { '1km': Number.NaN }),
    run(-7, { '1km': -5 }),
    { date: day(-8), activityType: 'run', bestEfforts: 'nope' },
  ];
  const [one] = ladder(logs, TODAY);
  assert.equal(one.efforts, 1);
  assert.equal(one.best?.timeSec, 300);
  assert.equal(one.best?.date, day(-(BEST_EFFORT_DAYS - 1)));
  assert.equal(ladder([run(-1, { '1km': 300 }, null)], TODAY)[0].best?.text, '5:00 · 11 Dec', 'a run with no distance still shows, without a distance');
});

test('every figure is one TalkBack stop with its label and count, and nothing is advice or a verdict', () => {
  const [one] = ladder([run(-40, { '1km': 280 }), run(-1, { '1km': 270 })], TODAY);
  assert.equal(
    one.spoken,
    '1 km best effort, 2 runs with a 1 km effort in the last 90 days. Best 4:30 · 11 Dec · 8.00 km run. New best this month. 2 bests set over the period.',
  );
  const screen = src('screens/BestEffortsTrialScreen.tsx');
  assert.match(screen, /useTrialResource\(bestEffortRunsSpec, gate\)/);
  assert.match(screen, /<TrialOff \/>/);
  assert.match(screen, /Couldn’t load your runs/);
  assert.match(screen, /<GroupCard\b[^>]*label=\{rung\.spoken\}/);
  assert.doesNotMatch(screen + src('data/best-efforts.ts'), /you should|try to|recommend|aim for|worse|slower than you|fetch\(|\.post\(|\.put\(/i);
  assert.doesNotMatch(src('data/best-efforts.ts'), /Math\.pow|Math\.exp|vdot/i, 'no formula of its own, and no prediction');
});
