import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dayText, stepsView, summaryLine } from '../src/features/trials/data/steps-sources.ts';

// #4861 item 2: where steps came from. Made-up dates and counts. The screen is Steps since #4612 and its rendered
// behaviour is in trials-steps-4612.test.ts.
const TODAY = '2026-12-17';
const treadmill = (date: string, steps: number | null) => ({ id: `t-${date}`, date, activityType: 'treadmill', steps });
const run = (date: string, steps: number) => ({ id: `r-${date}`, date, activityType: 'run', steps });

test('a day with only device steps says all of it is the device’s', () => {
  const view = stepsView([{ date: '2026-12-16', steps: 8100 }], [], TODAY);
  assert.deepEqual(view.days[0], { date: '2026-12-16', device: 8100, logged: 0, total: 8100 });
  assert.equal(dayText(view.days[0]), '8,100 steps, all from the device');
});

test('a day with both splits the total as the steps goal counts it; an outdoor run’s steps are already in the device’s', () => {
  const view = stepsView([{ date: '2026-12-16', steps: 8100 }], [treadmill('2026-12-16', 1320), run('2026-12-16', 4000), treadmill('2026-12-16', null)], TODAY);
  assert.equal(view.days[0].total, 9420);
  assert.equal(view.days[0].logged, 1320);
  assert.equal(dayText(view.days[0]), '9,420 steps: 8,100 from the device, 1,320 from treadmill sessions');
  // A treadmill-only day (no device count) is the session's steps and says so.
  const only = stepsView([], [treadmill('2026/12/15', 2500)], TODAY);
  assert.equal(only.days[1].total, 2500);
  assert.equal(dayText(only.days[1]), '2,500 steps, all from treadmill sessions');
  assert.equal(summaryLine(only), '1 of 28 days include treadmill steps.');
});

test('a day with none is no steps recorded, not zero; the window is 28 whole days ending yesterday', () => {
  const view = stepsView([{ date: '2026-12-17', steps: 500 }, { date: '2026-11-18', steps: 700 }], [treadmill('2026-12-17', 900)], TODAY);
  assert.equal(view.days.length, 28);
  assert.equal(view.days[0].date, '2026-12-16');
  assert.equal(view.days[27].date, '2026-11-19');
  assert.ok(view.days.every((d) => d.total === null), 'today and the day before the window are not in it');
  assert.equal(dayText(view.days[0]), 'No steps recorded');
  assert.equal(view.withSteps, 0);
  // A recorded zero is a reading.
  assert.equal(dayText(stepsView([{ date: '2026-12-16', steps: 0 }], [], TODAY).days[0]), '0 steps, all from the device');
});

test('#4874: a stored zero is a recorded day of 0, a day with no row is not', () => {
  const view = stepsView([{ date: '2026-12-16', steps: 0 }], [], TODAY);
  assert.equal(view.days.find((d) => d.date === '2026-12-16')!.total, 0);
  assert.equal(view.days.find((d) => d.date === '2026-12-15')!.total, null);
  assert.equal(view.withSteps, 1);
});
