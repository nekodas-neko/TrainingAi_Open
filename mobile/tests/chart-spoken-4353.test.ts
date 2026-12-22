import assert from 'node:assert/strict';
import test from 'node:test';
import { lineChartSpokenLabel, SPOKEN_POINT_LIMIT } from '../src/shared/ui/chart-spoken.ts';

// #4353 item 2: a line chart is read as a description, not as every raw point.
const series = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ label: '', value: 100 + (i % 7) }));

test('a short series is read point by point, with the unit', () => {
  const text = lineChartSpokenLabel('Pulse', [
    { label: 'Mon', value: 61 },
    { label: 'Tue', value: 63.25 },
  ], 'bpm');
  assert.equal(text, 'Pulse: Mon: 61 bpm; Tue: 63.3 bpm');
});

test('an ISO date label is spoken as a date', () => {
  const text = lineChartSpokenLabel('Weight', [{ label: '2026-11-24', value: 70 }], 'kg');
  assert.equal(text, 'Weight: 24 Nov: 70 kg');
});

test('a blank point name leaves no stray colon', () => {
  const text = lineChartSpokenLabel('Pulse', [{ label: '', value: 132 }, { label: ' ', value: 133 }], 'bpm');
  assert.equal(text, 'Pulse: 132 bpm; 133 bpm');
});

test('a long series is summarised: count, lowest, highest, latest', () => {
  const points = series(SPOKEN_POINT_LIMIT + 1);
  points[3].value = 90;
  points[5].value = 150;
  const text = lineChartSpokenLabel('Pulse', points, 'bpm');
  assert.match(text, /^Pulse: 13 readings, lowest 90 bpm, highest 150 bpm, latest \d+ bpm$/);
  assert.ok(text.length < 100);
});

test('a 2,700-point trace speaks a short summary', () => {
  assert.ok(lineChartSpokenLabel('Pulse', series(2700), 'bpm').length < 100);
});

test('gaps are not counted as readings', () => {
  const text = lineChartSpokenLabel('Pulse', [{ label: 'a', value: null }, { label: 'b', value: 60 }]);
  assert.equal(text, 'Pulse: b: 60');
});

test('a chart with no readings says so', () => {
  assert.equal(lineChartSpokenLabel('Heart rate', [], 'bpm'), 'Heart rate: no data');
});

test('a chart whose readings are all null says so', () => {
  const nulls = [{ label: 'Mon', value: null }, { label: 'Tue', value: null }];
  assert.equal(lineChartSpokenLabel('Heart rate', nulls, 'bpm'), 'Heart rate: no data');
});
