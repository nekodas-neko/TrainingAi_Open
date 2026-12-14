import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createScanDriver, SCAN_SETTLE_MS, type ScanApi } from '../src/integrations/ble/scan-driver.ts';

function harness() {
  const log: string[] = [];
  let clock = 0;
  const api: ScanApi = {
    async startDeviceScan(services) {
      log.push(`start ${services.join(',')}`);
    },
    async stopDeviceScan() {
      log.push('stop');
    },
  };
  const driver = createScanDriver(
    () => api,
    () => ({}),
    () => clock,
    async (ms) => {
      clock += ms;
    },
  );
  const flush = () => new Promise((r) => setTimeout(r, 0));
  return { driver, log, flush, tick: (ms: number) => (clock += ms) };
}
const noop = () => {};

test('a stop right after a start stops the scan once, after it settled, and never restarts it', async () => {
  const h = harness();
  h.driver.start(['a'], false, noop, noop);
  await h.flush(); // the start has been sent
  h.driver.stop();
  await h.flush();
  assert.deepEqual(h.log, ['start a', 'stop']);
});

test('a start overtaken by a stop in the same tick is never sent', async () => {
  const h = harness();
  h.driver.start(['a'], false, noop, noop);
  h.driver.stop();
  await h.flush();
  assert.deepEqual(h.log, []);
});

test('a quick restart swaps the scan without stopping an unregistered one', async () => {
  const h = harness();
  h.driver.start(['a'], false, noop, noop);
  await h.flush();
  h.driver.stop();
  h.driver.start(['a', 'b'], false, noop, noop);
  await h.flush();
  assert.deepEqual(h.log, ['start a', 'stop', 'start a,b']);
});

test('a scan that has had time to register is stopped at once', async () => {
  const h = harness();
  h.driver.start(['a'], false, noop, noop);
  await h.flush();
  h.tick(SCAN_SETTLE_MS + 1);
  h.driver.stop();
  await h.flush();
  assert.deepEqual(h.log, ['start a', 'stop']);
});

test('a stop with nothing running calls nothing', async () => {
  const h = harness();
  h.driver.stop();
  await h.flush();
  assert.deepEqual(h.log, []);
});

test('a start that throws synchronously reports the error once and leaves nothing running', async () => {
  const errors: string[] = [];
  const log: string[] = [];
  let throwOnStart = true;
  const api: ScanApi = {
    startDeviceScan(services) {
      if (throwOnStart) throw new Error('radio off');
      log.push(`start ${services.join(',')}`);
      return Promise.resolve();
    },
    async stopDeviceScan() {
      log.push('stop');
    },
  };
  const driver = createScanDriver(() => api, () => ({}), () => 0, async () => {});
  const flush = () => new Promise((r) => setTimeout(r, 0));
  driver.start(['a'], false, noop, (m) => errors.push(m));
  await flush();
  assert.deepEqual(errors, ['radio off']);
  throwOnStart = false;
  driver.start(['b'], false, noop, noop);
  await flush();
  assert.deepEqual(log, ['start b']); // no stop for the scan that never started
});

test('a rejected start reports once and a later start still runs', async () => {
  const errors: string[] = [];
  const log: string[] = [];
  let reject = true;
  const api: ScanApi = {
    async startDeviceScan(services) {
      if (reject) throw new Error('busy');
      log.push(`start ${services.join(',')}`);
    },
    async stopDeviceScan() {
      log.push('stop');
    },
  };
  const driver = createScanDriver(() => api, () => ({}), () => 0, async () => {});
  const flush = () => new Promise((r) => setTimeout(r, 0));
  driver.start(['a'], false, noop, (m) => errors.push(m));
  await flush();
  reject = false;
  driver.start(['b'], false, noop, noop);
  await flush();
  assert.deepEqual(errors, ['busy']);
  assert.deepEqual(log, ['start b']);
});

test('a stop during the settle wait still stops the scan', async () => {
  const h = harness();
  h.driver.start(['a'], false, noop, noop);
  await h.flush();
  h.driver.stop();
  h.driver.start(['a'], false, noop, noop);
  h.driver.stop(); // unmount while the swap is waiting
  await h.flush();
  assert.deepEqual(h.log, ['start a', 'stop']);
});
