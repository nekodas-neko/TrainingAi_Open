import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registerHooks } from 'node:module';

// #4928: the Health Connect check screen lists blood oxygen and breathing rate with their apps.

const at = '2026-11-20T05:00:00Z';
const metadata = (id: string, app: string) => ({
  id,
  dataOrigin: app,
  lastModifiedTime: at,
  recordingMethod: 2,
});
(globalThis as any).__records = {
  OxygenSaturation: [{ metadata: metadata('o', 'com.test.band'), time: at, percentage: 96.5 }],
  RespiratoryRate: [{ metadata: metadata('b', 'com.test.watch'), time: at, rate: 14.2 }],
};
const stubs: Record<string, string> = {
  '../health-connect/reader': `
    export const grantedHealthConnectTypes = async () => ['OxygenSaturation', 'RespiratoryRate'];
    export const requestHealthConnectPermissions = async () => [];`,
  'react-native-health-connect': `
    export const readRecords = async (type) => ({ records: globalThis.__records[type] ?? [] });`,
};
registerHooks({
  resolve(specifier, context, next) {
    if (specifier in stubs && !context.parentURL?.startsWith('stub:'))
      return { url: `stub:${encodeURIComponent(specifier)}`, shortCircuit: true };
    return next(specifier, context);
  },
  load(url, context, next) {
    if (!url.startsWith('stub:')) return next(url, context);
    return { format: 'module', source: stubs[decodeURIComponent(url.slice(5))], shortCircuit: true };
  },
});

test('the check lists both types like the others, with the app each came from', async () => {
  const { readHealthSnapshot } = await import(
    '../src/integrations/device-health/readHealth.android.ts'
  );
  const snapshot = await readHealthSnapshot('Australia/Brisbane');
  const entry = (key: string) => snapshot.inspection!.entries.find((row) => row.key === key)!;
  assert.equal(entry('OxygenSaturation').label, 'Blood oxygen');
  assert.equal(entry('OxygenSaturation').status, 'records');
  assert.equal(entry('OxygenSaturation').sources[0].name, 'com.test.band');
  assert.equal(entry('RespiratoryRate').label, 'Breathing rate');
  assert.equal(entry('RespiratoryRate').sources[0].name, 'com.test.watch');
  const metric = (key: string) => snapshot.metrics.find((row) => row.key === key)!;
  assert.equal(metric('OxygenSaturation').value, '96.5%');
  assert.equal(metric('RespiratoryRate').value, '14.2 /min');
});
