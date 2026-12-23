import assert from 'node:assert/strict';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import test from 'node:test';

import { appName, kindText, sourceName, whoEmpty, whoView } from '../src/features/trials/data/who-recorded.ts';

// #4871 item 2: Who recorded what. Made-up sources and dates. The screen is covered by trials-data-health-4612.
const TODAY = '2026-12-17';
const day = (back: number) => shiftDateStr(TODAY, -back);
const nights = (count: number, over: Record<string, unknown>, from = 0) => Array.from({ length: count }, (_, i) => ({ date: day(from + i), ...over }));
const kind = (view: ReturnType<typeof whoView>, name: string) => view.rows.find((r) => r.kind === name)!;

test('two sources for one kind: each counted, the larger first, and a typed night counted as typed by you', () => {
  const rows = [...nights(20, { sourceLabel: 'Health Connect' }), ...nights(3, { sourceLabel: 'Apple Health' }, 20), ...nights(1, { manualEntry: true, sourceLabel: 'Health Connect' }, 23)];
  const sleep = kind(whoView(rows, [], TODAY), 'Sleep');
  assert.deepEqual(sleep.counts, [
    { label: 'Health Connect', count: 20 },
    { label: 'Apple Health', count: 3 },
    { label: 'typed by you', count: 1 },
  ]);
  assert.equal(kindText(sleep), '20 nights from Health Connect, 3 nights from Apple Health, 1 night typed by you');
});

test('an unknown source: a blank or "unknown" stamp is not named, and is counted as such beside the named ones', () => {
  const rows = [...nights(5, { sourceLabel: 'Health Connect' }), { date: day(5), sourceLabel: 'unknown' }, { date: day(6), sourceLabel: '  ' }, { date: day(7) }];
  const sleep = kind(whoView(rows, [], TODAY), 'Sleep');
  assert.equal(kindText(sleep), '5 nights from Health Connect, 3 nights from a source that isn’t named');
  assert.equal(sourceName('unknown'), null);
  assert.equal(sourceName('band_two'), 'a source that isn’t named', 'a stamp the app has no word for is never shown as written');
  assert.equal(sourceName('oura_ble'), 'your ring');
  assert.equal(sourceName('oura_cloud'), 'your ring');
  assert.equal(sourceName('someone@example.com'), 'a source that isn’t named');
  assert.equal(sourceName('strava_user_1234'), 'a source that isn’t named');
  assert.equal(appName('Samsung Health'), 'Samsung Health', 'an app name the device reports is shown');
  assert.equal(appName('someone@example.com'), 'a source that isn’t named');
  assert.equal(appName('com.example.watch'), 'a source that isn’t named');
  assert.equal(appName('device 123456'), 'a source that isn’t named');
  // A night's label is a display name; one that is really an id or an address is never shown.
  const view = whoView([{ date: day(1), sourceLabel: 'oura_ble' }, { date: day(2), sourceLabel: 'someone@example.com' }, { date: day(3), sourceLabel: 'Health Connect' }], [{ date: day(1), source: 'oura_cloud' }], TODAY);
  const sleepLine = kindText(view.rows[0]);
  assert.doesNotMatch(sleepLine, /oura|@|_/i);
  assert.match(kindText(view.rows[1]), /your ring/);
  assert.equal(sourceName('manual'), 'typed by you');
});

test('a kind with no source on the phone says so, with how many there were; heart rate, steps and weight have none to read', () => {
  const view = whoView(nights(4, {}), [{ date: day(1), source: null }], TODAY);
  assert.equal(kindText(kind(view, 'Sleep')), '4 nights, source not on this phone');
  assert.equal(kindText(kind(view, 'Workouts')), '1 workout, source not on this phone');
  for (const name of ['Heart rate', 'Steps', 'Weight']) assert.equal(kindText(kind(view, name)), 'source not on this phone');
  assert.equal(kindText(kind(whoView([], [], TODAY), 'Sleep')), 'none in the last 30 days');
});

test('workouts read the source stamp of each logged activity', () => {
  const logs = [{ date: day(2), source: 'health_connect' }, { date: day(3), source: 'health_connect' }, { date: day(4), source: 'manual' }];
  assert.equal(kindText(kind(whoView([], logs, TODAY), 'Workouts')), '2 workouts from Health Connect, 1 workout typed by you');
});

test('only the last 30 days count, a repeated date is one night, and slashed dates are read', () => {
  const rows = [
    { date: day(0), sourceLabel: 'A' },
    { date: day(29).replace(/-/g, '/'), sourceLabel: 'A' },
    { date: day(30), sourceLabel: 'A' },
    { date: day(1), sourceLabel: 'A' },
    { date: day(1), sourceLabel: 'B' },
  ];
  const sleep = kind(whoView(rows, [], TODAY), 'Sleep');
  assert.equal(sleep.total, 3);
  assert.deepEqual(sleep.counts, [{ label: 'A', count: 3 }]);
  assert.equal(whoEmpty(whoView([], [], TODAY)), true);
});
