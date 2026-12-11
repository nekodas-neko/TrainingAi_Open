import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4341: an import tick re-renders HealthProvider (it holds the import hook) but not the consumers
// of the sleep or readings contexts. The real provider and both readings hooks run under react-dom
// in jsdom; only their native leaves are stubbed.
const provider = here('../../src/features/health/HealthProvider.tsx');
const stubs = here('./health-provider-stubs.ts');
const dom = await loadDom([
  {
    from: provider,
    to: stubs,
    specifiers: [
      '../../core/storage/StorageProvider',
      '../account/AccountProvider',
      '../workouts/WorkoutProvider',
      './useDeviceHealthImport',
      './data/AppleHealthImportStore',
    ],
  },
  {
    from: here('../../src/features/health/useHealthReadings.ts'),
    to: stubs,
    specifiers: ['../../integrations/device-health/readHealth'],
  },
  {
    from: here('../../src/features/health/useAppleSleepReadings.ts'),
    to: stubs,
    specifiers: [
      '../../integrations/device-health/readSleep',
      '../../integrations/device-health/platform',
      '../../core/reporting/index.ts',
    ],
  },
]);
const { HealthProvider, useAppleSleep, useHealthContext, useAppleImport } = await import(provider);
const { control, nights } = await import('./fixtures/health-provider-stubs.ts');

const renders = { sleep: 0, readings: 0, imported: 0 };
const seen: { sleep?: unknown; readings?: unknown } = {};
function Probe() {
  seen.sleep = useAppleSleep();
  renders.sleep++;
  return null;
}
function Readings() {
  seen.readings = useHealthContext();
  renders.readings++;
  return null;
}
function Import() {
  useAppleImport();
  renders.imported++;
  return null;
}
async function settle() {
  await dom.act(async () => dom.wait(30));
}

test('an import tick re-renders the import consumer and nobody else', async () => {
  await dom.act(async () =>
    dom.root.render(
      dom.h(HealthProvider, null, dom.h(Probe), dom.h(Readings), dom.h(Import)),
    ),
  );
  await settle();
  const sleep = seen.sleep;
  const readings = seen.readings;
  const before = { ...renders };
  await dom.act(async () => control.tickImport());
  await dom.act(async () => control.tickImport());
  assert.ok(renders.imported > before.imported, 'import state still reaches its consumer');
  assert.equal(renders.sleep, before.sleep, 'the sleep consumer did not re-render');
  assert.equal(renders.readings, before.readings, 'the readings consumer did not re-render');
  assert.equal(seen.sleep, sleep);
  assert.equal(seen.readings, readings);
});

test('a new sleep reading still reaches the sleep consumer', async () => {
  const before = renders.sleep;
  nights.push({ date: '2026-01-05', durationHours: 7 } as never);
  await dom.act(async () => {
    await (seen.sleep as { refresh: (manual: boolean) => Promise<void> }).refresh(true);
  });
  assert.ok(renders.sleep > before, 'the consumer re-rendered');
  assert.equal((seen.sleep as { nights: unknown[] }).nights.length, 1);
});

// The provider's refresh interval and app-state listener end with the tree, so the run can exit.
after(async () => {
  await dom.act(async () => dom.root.render(null));
});
