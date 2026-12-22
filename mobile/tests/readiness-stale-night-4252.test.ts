// #4252: a readiness score built on a night older than yesterday is not shown as today's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chipFigure, homeScoreChips } from '../src/features/home/data/score-chips.ts';
import { restDayCardModel } from '../src/features/home/data/recommendation-reasons.ts';

const today = '2026-11-08';
const readinessChip = (data: Parameters<typeof homeScoreChips>[0]) =>
  homeScoreChips(data, [], today).find((chip) => chip.key === 'readiness')!;
const card = (nightDate: string | undefined) =>
  restDayCardModel({
    readiness: { readinessDisplayScore: 82, nightDate },
    soreMuscles: [],
    consecutiveRestDays: 0,
    today,
  });

test('a 4-day-old night is a dash on the Readiness chip, never a number', () => {
  const chip = readinessChip({ readinessDisplayScore: 82, nightDate: '2026-11-04' });
  assert.deepEqual([chip.value, chipFigure(chip)], [null, { text: '—' }]);
});

test("last night's and tonight's score show unchanged, and so does a payload from before the date existed", () => {
  assert.equal(readinessChip({ readinessDisplayScore: 82, nightDate: today }).value, 82);
  assert.equal(readinessChip({ readinessDisplayScore: 82, nightDate: '2026-11-07' }).value, 82);
  assert.equal(readinessChip({ readinessDisplayScore: 82 }).value, 82);
});

test('the Rest Day reasons take no readiness from a 4-day-old night', () => {
  const stale = card('2026-11-04');
  const fresh = card('2026-11-07');
  assert.notDeepEqual(stale, fresh);
  assert.deepEqual(stale, card(undefined) && restDayCardModel({
    readiness: { readinessDisplayScore: null, nightDate: '2026-11-04' },
    soreMuscles: [], consecutiveRestDays: 0, today,
  }));
  assert.deepEqual(fresh, card(undefined));
});
