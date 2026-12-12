import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import {
  DEFAULT_RING_ALERT,
  checkRingAlert,
  chargeTimeText,
  clearRingAlertFired,
  daysLeftText,
  isReadingStale,
  readingState,
  STALE_READING_MIN,
  drainChart,
  parseRingAlert,
  readingAge,
  ringBatteryTone,
  ringBatteryWord,
  ringAlertWanted,
} from '../src/features/devices/data/ring-battery.ts';
import { ringBatterySpec } from '../src/features/health/data/body-models.ts';

const reading = (percent: number, over: Partial<{ charging: boolean; ageMinutes: number }> = {}) => ({
  percent,
  charging: false,
  ageMinutes: 10,
  ...over,
});

test('the alert fires once per low spell at the owner’s level, and re-arms 5 points above it', () => {
  let settings = { ...DEFAULT_RING_ALERT, level: 20 };
  let verdict = checkRingAlert(settings, reading(19));
  assert.equal(verdict.notify, true);
  settings = verdict.settings;
  assert.equal(checkRingAlert(settings, reading(12)).notify, false);
  settings = checkRingAlert(settings, reading(100, { charging: true })).settings;
  assert.equal(settings.fired, false);
  assert.equal(checkRingAlert(settings, reading(18)).notify, true);
});

test('a reading over a day old, or none, never alerts', () => {
  assert.equal(checkRingAlert(DEFAULT_RING_ALERT, reading(5, { ageMinutes: 25 * 60 })).notify, false);
  assert.equal(checkRingAlert(DEFAULT_RING_ALERT, null).notify, false);
});

test('switched off, the alert stays quiet and an open spell alerts once when switched on', () => {
  const off = { ...DEFAULT_RING_ALERT, enabled: false };
  const verdict = checkRingAlert(off, reading(10));
  assert.equal(verdict.notify, false);
  assert.equal(verdict.settings.fired, false);
  assert.equal(checkRingAlert({ ...verdict.settings, enabled: true }, reading(10)).notify, true);
});

test('saved alert settings that are missing or damaged read as the defaults', () => {
  assert.deepEqual(parseRingAlert(null), DEFAULT_RING_ALERT);
  assert.deepEqual(parseRingAlert('not json'), DEFAULT_RING_ALERT);
  assert.deepEqual(parseRingAlert('{"enabled":false,"level":15}'), { enabled: false, level: 15, fired: false });
});

test('the reading’s age, days left and charge time read in plain words', () => {
  const now = new Date('2026-10-26T02:00:00Z');
  assert.equal(readingAge(0.2, now), 'less than a minute ago');
  assert.equal(readingAge(14, now), '14 minutes ago');
  assert.equal(readingAge(180, now), 'about 3 hours ago');
  assert.equal(readingAge(3 * 1440, now), '3 days ago');
  assert.equal(daysLeftText(0.4), 'less than a day');
  assert.equal(daysLeftText(1.2), '1 day');
  assert.equal(daysLeftText(2.6), '3 days');
  assert.equal(chargeTimeText(4200), '1h 10m');
});

test('the drain chart names each month under its first point', () => {
  const { points, axisLabels } = drainChart([
    { day: '2026-07-30', drainPct: 18 },
    { day: '2026-07-31', drainPct: 19 },
    { day: '2026-08-01', drainPct: 20 },
  ]);
  assert.deepEqual(axisLabels, ['Jul', '', 'Aug']);
  assert.equal(points[2].value, 20);
  assert.ok(points[1].x > points[0].x);
});

test('the battery resource reads the server’s answer and tolerates a missing series', () => {
  const parsed = ringBatterySpec.schema.parse({
    latest: { percent: 64, charging: false, tsMs: 1, ageMinutes: 14 },
    drainPerDayPct: 19,
    daysLeft: 3.1,
    daysBetweenCharges: null,
    avgChargeSec: null,
    lastChargedMs: null,
  });
  assert.equal(parsed.latest?.percent, 64);
  assert.deepEqual(parsed.series, []);
  assert.equal(ringBatterySpec.schema.parse({ latest: null }).latest, null);
});

test('closing the open spell for a new owner keeps the chosen level and switch (#3435)', () => {
  const saved = JSON.stringify({ enabled: false, level: 30, fired: true });
  assert.deepEqual(JSON.parse(clearRingAlertFired(saved)!), { enabled: false, level: 30, fired: false });
  assert.equal(clearRingAlertFired(null), null);
  // The next account's first low reading alerts again.
  const settings = parseRingAlert(clearRingAlertFired(JSON.stringify({ ...DEFAULT_RING_ALERT, fired: true })));
  assert.equal(checkRingAlert(settings, reading(10)).notify, true);
});

const NOW = Date.parse('2026-11-03T02:00:00Z');
const hoursAgo = (h: number) => ({ tsMs: NOW - h * 3_600_000 });

test('the ring card treats a reading under a day old as current, over a day as stale, none as none', () => {
  assert.equal(STALE_READING_MIN, 24 * 60);
  assert.equal(readingState(hoursAgo(2), NOW), 'fresh');
  assert.equal(readingState(hoursAgo(24), NOW), 'fresh');
  assert.equal(readingState(hoursAgo(25), NOW), 'stale');
  assert.equal(readingState(hoursAgo(17 * 24), NOW), 'stale');
  assert.equal(readingState(null, NOW), 'none');
});

test('the alert and the card agree on what is stale', () => {
  assert.equal(isReadingStale(STALE_READING_MIN), false);
  assert.equal(isReadingStale(STALE_READING_MIN + 1), true);
  const stale = reading(5, { ageMinutes: 17 * 24 * 60 });
  assert.equal(checkRingAlert(DEFAULT_RING_ALERT, stale).notify, false);
  assert.equal(checkRingAlert(DEFAULT_RING_ALERT, stale).settings.fired, false);
  assert.equal(checkRingAlert(DEFAULT_RING_ALERT, reading(5, { ageMinutes: 60 })).notify, true);
});

test('the Settings “Live workout status” line is information only, with no Coming soon badge', () => {
  const src = readFileSync(
    new URL('../src/features/settings/screens/SettingsScreen.tsx', import.meta.url),
    'utf8',
  );
  assert.match(
    src,
    /<AppText variant="caption" tone="muted">\s*Live workout status: shown as an Android Live Update while a workout runs\.\s*<\/AppText>/,
  );
  assert.doesNotMatch(src, /<ListRow/);
  assert.doesNotMatch(src, /FeatureRow|Coming soon/);
});

test('the Health “Connected devices” row opens Devices and no row says the ring is deferred', () => {
  const src = readFileSync(
    new URL('../src/features/health/components/BodyPanel.tsx', import.meta.url),
    'utf8',
  );
  assert.match(src, /title="Connected devices"[^>]*onPress=\{openDevices\}/s);
  assert.doesNotMatch(src, /remain deferred/);
});

test('the ring alert asks for notification permission only when it is on and the ring has a reading (#3434)', () => {
  assert.equal(ringAlertWanted({ enabled: true, level: 20, fired: false }, true), true);
  assert.equal(ringAlertWanted({ enabled: false, level: 20, fired: false }, true), false);
  assert.equal(ringAlertWanted({ enabled: true, level: 20, fired: false }, false), false);
});

test('the ring battery reads by the owner’s alert level, the same on every screen (#4241)', () => {
  assert.equal(ringBatteryTone(30, 20), 'ok');
  assert.equal(ringBatteryTone(19, 20), 'low');
  assert.equal(ringBatteryTone(20, 20), 'ok');
  // the old Health cut-offs (60 / 25) no longer decide anything
  assert.equal(ringBatteryTone(50, 20), 'ok');
  assert.equal(ringBatteryTone(24, 20), 'ok');
  // moving the alert level moves the cut-off for the same reading
  assert.equal(ringBatteryTone(28, 30), 'low');
  assert.equal(ringBatteryTone(28, 25), 'ok');
  assert.equal(ringBatteryWord('low'), 'Low');
  assert.equal(ringBatteryWord('ok'), null);
});

test('both screens use the one helper and no fixed cut-off is left', () => {
  const health = readFileSync(new URL('../src/features/health/components/BodyActivityCards.tsx', import.meta.url), 'utf8');
  const devices = readFileSync(new URL('../src/features/devices/components/RingBatteryCard.tsx', import.meta.url), 'utf8');
  assert.match(health, /ringBatteryTone\(/);
  assert.match(devices, /ringBatteryTone\(/);
  assert.doesNotMatch(health, /level >= (60|25)/);
});
