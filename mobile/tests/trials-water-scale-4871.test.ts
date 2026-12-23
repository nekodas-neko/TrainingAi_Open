import assert from 'node:assert/strict';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import test from 'node:test';
import { WATER_MIN_DAYS, changeText, groupText, leftOutLine, waterEmpty, waterView } from '../src/features/trials/data/water-scale.ts';

// #4871 item 1: Water and the scale. Made-up days and weights; the clock is held at local midday of the fixture day (#4855).
const TODAY = '2026-12-17';
const day = (back: number) => shiftDateStr(TODAY, -back);

/** `count` consecutive days from `start` back, each with `ml` of water and a weigh-in that rises `step` kg the next morning. */
function days(start: number, count: number, ml: number, base: number, step: number) {
  const rows: { date: string; waterMl?: number; weightKg?: number }[] = [];
  for (let i = 0; i < count; i += 1) {
    const back = start + i * 2; // every other day, so one day's next morning is not the next pair's start
    rows.push({ date: day(back), waterMl: ml, weightKg: base });
    rows.push({ date: day(back - 1), weightKg: base + step });
  }
  return rows;
}

test('a day with no next-morning weigh-in is left out and counted, not read as no change', () => {
  const rows = [...days(20, 8, 2800, 80, 0.3), { date: day(3), waterMl: 3000, weightKg: 80 }];
  const view = waterView(rows, TODAY);
  assert.equal(view.groups[0].n, 8);
  assert.equal(view.leftOut, 1);
  assert.equal(leftOutLine(view), '1 day left out: no weigh-in that day or the next morning.');
  // A day with no weigh-in of its own has no day before to change from.
  assert.equal(waterView([{ date: day(5), waterMl: 3000 }, { date: day(4), weightKg: 80 }], TODAY).leftOut, 1);
});

test('a group of 7 days is hidden, with its count and the floor; 8 days shows the median', () => {
  const seven = waterView(days(20, 7, 2800, 80, 0.3), TODAY);
  assert.equal(seven.groups[0].n, 7);
  assert.equal(seven.groups[0].medianKg, null);
  assert.equal(groupText(seven.groups[0]), 'not enough days yet: 7 of at least 8');
  const eight = waterView(days(20, WATER_MIN_DAYS, 2800, 80, 0.3), TODAY);
  assert.equal(eight.groups[0].medianKg !== null && Math.round(eight.groups[0].medianKg * 10), 3);
  assert.equal(groupText(eight.groups[0]), 'the next morning’s weigh-in was a median of 0.3 kg above the day before (8 days)');
});

test('the figure is the median, not the mean, and a lower day reads below', () => {
  // Eight changes: seven of +0.2 and one of +3.0; the mean would be 0.55, the median is 0.2.
  const rows = [...days(40, 7, 2600, 80, 0.2), ...days(10, 1, 2600, 80, 3)];
  assert.equal(waterView(rows, TODAY).groups[0].medianKg!.toFixed(1), '0.2');
  const below = waterView(days(20, 9, 1000, 80, -0.1), TODAY);
  assert.equal(groupText(below.groups[1]), 'the next morning’s weigh-in was a median of 0.1 kg below the day before (9 days)');
  assert.equal(changeText(0.04), 'about the same as the day before');
});

test('2.5 l is in the high group, 1.5 l is in neither; an unlogged or zero day is in no group', () => {
  const rows = [
    { date: day(20), waterMl: 2500, weightKg: 80 },
    { date: day(19), weightKg: 80.5 },
    { date: day(18), waterMl: 1500, weightKg: 80 },
    { date: day(17), weightKg: 79 },
    { date: day(16), waterMl: 0, weightKg: 80 },
    { date: day(15), weightKg: 79 },
  ];
  const view = waterView(rows, TODAY);
  assert.equal(view.groups[0].n, 1);
  assert.equal(view.groups[1].n, 0);
  assert.equal(view.waterDays, 1);
});

test('only the 90 days before today count, and dates with slashes are read', () => {
  const rows = [
    { date: day(0), waterMl: 3000, weightKg: 80 },
    { date: day(91), waterMl: 3000, weightKg: 80 },
    { date: day(92), weightKg: 81 },
    { date: day(90).replace(/-/g, '/'), waterMl: 3000, weightKg: 80 },
    { date: day(89), weightKg: 80.4 },
  ];
  const view = waterView(rows, TODAY);
  assert.equal(view.waterDays, 1, 'today and the day before the window are not in it');
  assert.equal(view.groups[0].n, 1);
  assert.equal(waterEmpty(waterView([], TODAY)), true);
});
