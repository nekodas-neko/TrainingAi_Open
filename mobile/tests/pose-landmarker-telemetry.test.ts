import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { findTelemetryBackend, parentChains } from '../scripts/check-no-telemetry-backend.mjs';

// The pose library (tasks-core) carries Google's datatransport runtime, whose CCT backend uploads
// usage statistics. These checks hold it out of the build. The source-grep test in
// pose-landmarker-privacy.test.ts reads only our Kotlin and cannot see a library's code, so it is
// not enough on its own; the real graph check runs in the Native Android job on Gradle's output.
const android = join(import.meta.dirname, '..', 'modules', 'pose-landmarker', 'android');

test('the graph check fails on a pose-library chain that holds the CCT backend and passes without it', () => {
  const bad = [
    '+--- com.google.mediapipe:tasks-vision:0.10.26',
    '|    \\--- com.google.mediapipe:tasks-core:0.10.26',
    '|         \\--- com.google.android.datatransport:transport-backend-cct:3.1.0',
  ].join('\n');
  assert.equal(findTelemetryBackend(bad).length, 1);
  const good = bad.split('\n').slice(0, 2).join('\n');
  assert.equal(findTelemetryBackend(good).length, 0);
});

test('a chain through another library (the barcode scanner) is reported but is not this module\'s failure', () => {
  const other = [
    '+--- com.google.mediapipe:tasks-vision:0.10.26',
    '+--- com.google.mlkit:barcode-scanning:17.3.0',
    '|    \\--- com.google.android.datatransport:transport-backend-cct:2.3.3 -> 3.1.9',
  ].join('\n');
  assert.equal(parentChains(other).length, 1);
  assert.equal(findTelemetryBackend(other).length, 0);
});

test('the module build excludes the CCT backend from every configuration', () => {
  const gradle = readFileSync(join(android, 'build.gradle'), 'utf8');
  assert.match(gradle, /exclude group: 'com\.google\.android\.datatransport', module: 'transport-backend-cct'/);
});

test('the module manifest removes the datatransport service, job service and alarm receiver', () => {
  const manifest = readFileSync(join(android, 'src', 'main', 'AndroidManifest.xml'), 'utf8');
  for (const [tag, name] of [
    ['service', 'com.google.android.datatransport.runtime.backends.TransportBackendDiscovery'],
    ['service', 'com.google.android.datatransport.runtime.scheduling.jobscheduling.JobInfoSchedulerService'],
    ['receiver', 'com.google.android.datatransport.runtime.scheduling.jobscheduling.AlarmManagerSchedulerBroadcastReceiver'],
  ]) {
    const re = new RegExp(`<${tag}[^>]*android:name="${name.replace(/\./g, '\\.')}"[^>]*tools:node="remove"`);
    assert.match(manifest, re, name);
  }
});

test('the release job runs the graph check', () => {
  const wf = readFileSync(join(import.meta.dirname, '..', '..', '.github', 'workflows', 'mobile.yml'), 'utf8');
  assert.match(wf, /check-no-telemetry-backend\.mjs/);
});
