// #4417 row 3: what counts as "no ring, strap or other heart-rate source at all".
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

const hook = here('../../src/features/home/data/useNoEnergySource.ts');
const dom = await loadDom([
  {
    from: hook,
    to: here('./no-energy-stubs-4363.ts'),
    specifiers: ['react-native', '../../health/data/HealthDataProvider', '../../health/data/models',
      '../../workouts/data/WorkoutDataProvider', '../../../integrations/device-health/granted',
      '../../devices/scale/ScaleProvider', '../../devices/strap/StrapProvider', '../../health/HealthProvider'],
  },
]);
const { useNoHeartSource } = await import(hook);
const { world } = await import('./fixtures/no-energy-stubs-4363.ts');

const nothing = () =>
  Object.assign(world, {
    connection: { connected: false },
    overview: { today: null, recent: [], measuredLatest: { window: [], older: {} } },
    zones: { hasHrSource: false, days: [] },
    nights: [],
    imported: { ready: true, enabled: false, needsPermission: false },
    granted: false,
    strap: { ready: true, paired: null },
    scale: { ready: true, paired: null },
    asked: [],
  });
let answer = false;
function Probe() {
  answer = useNoHeartSource();
  return null;
}
async function ask(change: object = {}) {
  nothing();
  Object.assign(world, change);
  await dom.act(async () => {
    dom.root.render(dom.h(Probe, { key: Math.random() }));
    await dom.wait(0);
  });
  return answer;
}

test('nothing connected, nothing on file and the server has no heart rate', async () => {
  assert.equal(await ask(), true);
});

test('a scale is not a heart-rate source', async () => {
  assert.equal(await ask({ scale: { ready: true, paired: { id: 'a' } } }), true);
});

test('any source, or any reading, keeps the cards', async () => {
  assert.equal(await ask({ connection: { connected: true } }), false);
  assert.equal(await ask({ granted: true }), false);
  assert.equal(await ask({ strap: { ready: true, paired: { id: 'a' } } }), false);
  assert.equal(await ask({ zones: { hasHrSource: true, days: [] } }), false);
  assert.equal(await ask({ nights: [{}] }), false);
});

test('a read that failed or is still loading is never "no source"', async () => {
  assert.equal(await ask({ connection: undefined }), false);
  assert.equal(await ask({ zones: null }), false);
  assert.equal(await ask({ zones: { hasHrSource: null, days: [] } }), false);
  assert.equal(await ask({ overview: null }), false);
  assert.equal(await ask({ strap: { ready: false, paired: null } }), false);
});
