import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import {
  importStatusLines,
  permissionAnswer,
} from '../src/features/health/data/device-import.ts';

// #4928: the two permissions are declared, and the words around them stay true without them.

test('the app declares the blood oxygen and breathing rate permissions', async () => {
  const { default: build } = await import('../app.config.js');
  const config = build({ config: { plugins: [] } });
  for (const name of ['READ_OXYGEN_SATURATION', 'READ_RESPIRATORY_RATE'])
    assert.ok(config.android.permissions.includes(`android.permission.health.${name}`), name);
});

test('records waiting on either permission are named in plain words', () => {
  const [line] = importStatusLines({ held: { OxygenSaturation: 3, RespiratoryRate: 2 } });
  assert.match(line, /blood oxygen, breathing rate \(permission off\)/);
});

test('with only the older permissions the answer says the two are still missing', () => {
  const answer = permissionAnswer(
    { granted: ['Steps'], missing: ['OxygenSaturation', 'RespiratoryRate'] },
    'Health Connect',
  );
  assert.equal(answer.proceed, true);
  assert.match(answer.text, /Still missing: OxygenSaturation, RespiratoryRate/);
});

test('one of the two alone is not taken for a source of activity or sleep', () => {
  const granted = readFileSync(
    new URL('../src/integrations/device-health/granted.android.ts', import.meta.url),
    'utf8',
  );
  assert.match(granted, /\.some\(\(type\) => !isAskFirstHealthConnectType\(type\)\)/);
});
