// #4227: the app names the three phases Build, Intensify and Peak. The stored ids do not change.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { phaseLabel, phaseLongLabel } from '@trainingai/shared/ai-periodization/status-labels';

test('both label maps say Build, Intensify and Peak', () => {
  const ids = ['baseline', 'accumulation', 'intensification', 'realisation', 'deload'];
  const names = ['Baseline', 'Build', 'Intensify', 'Peak', 'Deload'];
  assert.deepEqual(ids.map(phaseLabel), names);
  assert.deepEqual(ids.map(phaseLongLabel), names);
});

test('no screen capitalises a stored phase id to print it', () => {
  const root = join(import.meta.dirname, '../src');
  const offenders = readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.tsx?$/.test(file) && !file.includes('__check_fixture__'))
    .filter((file) => /capitalize\([^)]*(phase|current\b)/.test(readFileSync(join(root, file), 'utf8')));
  assert.deepEqual(offenders, []);
});
