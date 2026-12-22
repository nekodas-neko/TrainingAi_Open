import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { zoneCoverageNote, zoneWindowDays } from '../src/features/health/data/zone-rows.ts';

// #4416 item 6: Time in Zones keeps a bar position for every day of its window.

const hit = (day: string) => ({ day, seconds: [60, 120, 0, 0, 0] });

test('three days of heart rate in a week give seven positions, empty where there is none', () => {
  // The server drops days with no heart rate: here Fri, Sun and Tue came back.
  const days = zoneWindowDays('2026-10-07', 7, [
    hit('2026-10-02'),
    hit('2026-10-04'),
    hit('2026-10-06'),
  ]);
  assert.deepEqual(
    days.map((d) => d.day),
    ['2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04', '2026-10-05', '2026-10-06', '2026-10-07'],
  );
  assert.deepEqual(
    days.map((d) => d.hasData),
    [false, true, false, true, false, true, false],
  );
  assert.deepEqual(days[2].seconds, [0, 0, 0, 0, 0]);
  assert.deepEqual(days[1].seconds, [60, 120, 0, 0, 0]);
  assert.equal(zoneCoverageNote(days), '3 of 7 days with heart rate');
});

test('the window crosses a month end without skipping or repeating a day', () => {
  const days = zoneWindowDays('2026-11-02', 7, []);
  assert.deepEqual(
    days.map((d) => d.day),
    ['2026-10-27', '2026-10-28', '2026-10-29', '2026-10-30', '2026-10-31', '2026-11-01', '2026-11-02'],
  );
  assert.equal(zoneCoverageNote(days), '0 of 7 days with heart rate');
});

test('a one-day window has no coverage note', () => {
  const days = zoneWindowDays('2026-10-07', 1, [hit('2026-10-07')]);
  assert.equal(days.length, 1);
  assert.equal(zoneCoverageNote(days), null);
});

test('the card draws the windowed days, not only the returned ones', () => {
  const src = readFileSync(
    new URL('../src/features/health/components/RecordedHealthCards.tsx', import.meta.url),
    'utf8',
  );
  assert.match(src, /bars=\{days\.map\(/);
  assert.doesNotMatch(src, /bars=\{state\.data\.days\.map\(/);
});
