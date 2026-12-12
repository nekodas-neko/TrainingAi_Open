import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DIGEST_TODAY_ONLY,
  TRENDS_OFFLINE,
  dayTotalsHeading,
  digestCardText,
  trendsEmptyNotice,
} from '../src/features/nutrition/data/day-digest.ts';

// #4595: End of Day on a past day must not read as today. Dates are plain strings, so no clock is held.
const today = '2026-12-12';

test('the totals card is headed "Today’s totals" only for today', () => {
  assert.equal(dayTotalsHeading('2026-12-12', today), 'Today’s totals');
});

test('yesterday’s card says so', () => {
  assert.equal(dayTotalsHeading('2026-12-11', today), 'Yesterday’s totals');
});

test('an older day is headed with its date from the shared formatter', () => {
  assert.equal(dayTotalsHeading('2026-12-07', today), 'Totals for Monday 7 December');
  assert.equal(dayTotalsHeading('2026-11-30', today), 'Totals for Monday 30 November');
});

test('a day from an earlier year carries its year', () => {
  assert.equal(dayTotalsHeading('2025-12-08', today), 'Totals for Monday 8 December 2025');
});

test('the digest card says it is only written for today on a past day', () => {
  assert.equal(DIGEST_TODAY_ONLY, 'The daily digest is only written for today.');
  const past = { isToday: false, answered: true, digest: null, error: null };
  assert.equal(digestCardText(past), DIGEST_TODAY_ONLY);
});

test('an empty comparison card says why while offline, and only then', () => {
  assert.equal(trendsEmptyNotice({ hasRows: false, offline: true }), TRENDS_OFFLINE);
  assert.equal(trendsEmptyNotice({ hasRows: false, offline: false }), null);
  assert.equal(trendsEmptyNotice({ hasRows: true, offline: true }), null);
});
