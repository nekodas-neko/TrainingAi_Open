import assert from 'node:assert/strict';
import { test } from 'node:test';
import { anySourceConnected, everHadReading } from '../src/features/home/data/energy-source.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4363 choice 3A, rendered: Energy says why it is empty.
const hero = here('../../src/features/home/components/HomeEnergy.tsx');
const card = here('../../src/features/home/components/NoEnergySource.tsx');
const hook = here('../../src/features/home/data/useNoEnergySource.ts');
const stubs = here('./no-energy-stubs-4363.ts');
const ui = ['../../../shared/ui', '../../../shared/theme/ThemeProvider'];
const data = ['../../health/data/HealthDataProvider', '../../health/data/models', '../../workouts/data/WorkoutDataProvider'];
const dom = await loadDom([
  {
    from: hero,
    to: stubs,
    specifiers: ['react-native', '../../../shared/ui/Pressable', ...ui, ...data, '../../../shared/battery-color',
      '../../../shared/ui/layoutMotion', '../../../shared/ui/useReducedMotion',
      '../../health/components/BodyBatteryDetails', '../../weather/WeatherProvider',
      '../../weather/data/background', '../data/HomeProvider', './EnergyGauge', './HomeScores'],
  },
  { from: card, to: stubs, specifiers: [...ui, '../../../integrations/device-health/platform'] },
  {
    from: hook,
    to: stubs,
    specifiers: ['react-native', ...data, '../../../integrations/device-health/granted',
      '../../devices/scale/ScaleProvider', '../../devices/strap/StrapProvider', '../../health/HealthProvider'],
  },
]);
// The redirects above hand a .ts file to a .tsx importer; the two .tsx subjects load as usual.
const { HomeEnergy } = await import(hero);
const { world } = await import('./fixtures/no-energy-stubs-4363.ts');
const text = () => document.getElementById('root')!.textContent ?? '';
const opened: string[] = [];
const heading = 'Connect a ring or watch to see Energy';

const nothing = () =>
  Object.assign(world, {
    connection: { connected: false },
    overview: { today: null, recent: [], measuredLatest: { window: [], older: {} } },
    battery: { hasData: false, anchorSource: 'default', anchor: 0, anchorProvisional: false, current: 0, series: [] },
    nights: [],
    imported: { ready: true, enabled: false, needsPermission: false },
    granted: false,
    strap: { ready: true, paired: null },
    scale: { ready: true, paired: null },
    asked: [],
  });
async function show() {
  await dom.act(async () => {
    dom.root.render(dom.h(HomeEnergy, {
      key: Math.random(),
      onOpen: () => {},
      openDevices: () => opened.push('devices'),
      openData: () => opened.push('data'),
    }));
    await dom.wait(0);
  });
}

test('nothing connected and never a reading: says why, at every size, with both ways in', async () => {
  for (const size of ['full', 'compact', 'slim']) {
    nothing();
    world.size = size;
    await show();
    assert.ok(text().includes(heading), size);
    assert.ok(text().includes('Energy is worked out from heart rate and sleep. Nothing is connected yet.'));
    assert.ok(!text().includes('No data yet'));
    assert.ok(text().includes('scores'), 'the scores stay');
  }
  await dom.click('Devices');
  await dom.click('Health Connect');
  assert.deepEqual(opened, ['devices', 'data']);
});

test('any source keeps the wait, and the year of figures is not read', async () => {
  for (const [name, set] of Object.entries<() => void>({
    ring: () => void (world.connection = { connected: true }),
    stoppedRing: () => void (world.connection = { connected: false, reauthRequired: true }),
    healthApp: () => void (world.granted = true),
    importOn: () => void (world.imported = { ready: true, enabled: true, needsPermission: false }),
    strap: () => void (world.strap = { ready: true, paired: { id: 'a' } }),
    scale: () => void (world.scale = { ready: true, paired: { id: 'b' } }),
  })) {
    nothing();
    set();
    await show();
    assert.ok(!text().includes(heading), name);
    assert.ok(!world.asked.includes('/api/body-metadata'), name);
  }
});

test('never while anything is still unknown', async () => {
  for (const [name, set] of Object.entries<() => void>({
    ring: () => void (world.connection = undefined),
    healthStore: () => void (world.imported = { ready: false, enabled: false, needsPermission: false }),
    strap: () => void (world.strap = { ready: false, paired: null }),
    nights: () => void (world.nights = null),
    figures: () => void (world.overview = null),
    energy: () => void (world.battery = null),
  })) {
    nothing();
    set();
    await show();
    assert.ok(!text().includes(heading), name);
  }
});

test('a reading once had keeps the wait', async () => {
  for (const [name, set] of Object.entries<() => void>({
    night: () => void (world.nights = [{ date: '2025-12-30' }]),
    feed: () => void (world.connection = { connected: false, lastDataAt: '2025-06-01T00:00:00Z' }),
    oldHeart: () => void (world.overview = { recent: [], measuredLatest: { window: [], older: { restingHeartRate: { value: 55, date: '2025-04-01' } } } }),
    recentHrv: () => void (world.overview = { recent: [{ hrvMs: 40 }] }),
  })) {
    nothing();
    set();
    await show();
    assert.ok(!text().includes(heading), name);
  }
});

test('the two answers on their own', () => {
  assert.equal(anySourceConnected({ ring: null, healthApp: true, strap: false, scale: false }), true);
  assert.equal(anySourceConnected({ ring: null, healthApp: false, strap: false, scale: false }), null);
  assert.equal(everHadReading({ nights: null, overview: null, feedLastDataAt: undefined }), null);
});

test('a year the server could not read is unknown, not never', () => {
  const overview = { today: null, recent: [], measuredLatest: null };
  assert.equal(everHadReading({ nights: [], overview, feedLastDataAt: null }), null);
  const read = { ...overview, measuredLatest: { window: [], older: {} } };
  assert.equal(everHadReading({ nights: [], overview: read, feedLastDataAt: null }), false);
  assert.equal(everHadReading({ nights: [{}], overview, feedLastDataAt: null }), true);
});
