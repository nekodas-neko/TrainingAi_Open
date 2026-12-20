import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { components, telemetryLeft, TELEMETRY_COMPONENTS, unexpectedExported, implicitlyExported, isDebuggable, findMerged } from '../scripts/check-merged-manifest.mjs';

// #4908: the merged manifest check finds Google's usage-statistics components and lists exported ones.
const manifest = (extra: string) => `<manifest><application>
  <activity android:name=".MainActivity" android:exported="true"/>
  <service android:name="expo.modules.x.Svc" android:exported="false"/>
  ${extra}
</application></manifest>`;

test('a manifest without the usage-statistics components passes', () => {
  assert.deepEqual(telemetryLeft(manifest('')), []);
});

test('each usage-statistics component left in the merged manifest is reported', () => {
  for (const name of TELEMETRY_COMPONENTS as string[]) {
    const xml = manifest(`<service android:name="${name}" android:exported="false"></service>`);
    assert.deepEqual(telemetryLeft(xml), [name]);
  }
});

test('exported components are listed with their permission', () => {
  const xml = manifest('<activity-alias android:name=".Alias" android:exported="true" android:permission="x.P"/>');
  const exported = (components(xml) as { name: string; exported: string | null; permission: string | null }[]).filter((c) => c.exported === 'true');
  assert.deepEqual(exported.map((c) => [c.name, c.permission]), [['.MainActivity', null], ['.Alias', 'x.P']]);
});

// #4932 item 2: the release build is held to an allowlist.
test('exported components on the allowlist pass, any other is reported', () => {
  const ok = manifest('<receiver android:name="androidx.profileinstaller.ProfileInstallReceiver" android:exported="true" android:permission="android.permission.DUMP"/>');
  assert.deepEqual(unexpectedExported(ok), []);
  const bad = manifest('<service android:name="com.example.Open" android:exported="true"/>');
  assert.deepEqual((unexpectedExported(bad) as { name: string }[]).map((c) => c.name), ['com.example.Open']);
});

test('a component with an intent filter and no exported attribute is reported', () => {
  const xml = manifest('<receiver android:name="com.example.Rx"><intent-filter><action android:name="x"/></intent-filter></receiver>');
  assert.deepEqual((implicitlyExported(xml) as { name: string }[]).map((c) => c.name), ['com.example.Rx']);
  assert.deepEqual(implicitlyExported(manifest('<receiver android:name="com.example.Rx" android:exported="false"><intent-filter><action android:name="x"/></intent-filter></receiver>')), []);
  assert.deepEqual(implicitlyExported(manifest('<receiver android:name="com.example.Plain"/>')), []);
});

test('android:debuggable="true" is detected', () => {
  assert.equal(isDebuggable('<manifest><application android:debuggable="true"/></manifest>'), true);
  assert.equal(isDebuggable('<manifest><application android:debuggable="false"/></manifest>'), false);
});

test('findMerged needs an explicit variant', () => {
  assert.throws(() => findMerged('.', 'staging'), /variant/);
});

// Fix round 1: names match in full, and the script itself fails closed.
const withPkg = (body: string) => `<manifest package="com.example.app"><application>${body}</application></manifest>`;

test('a look-alike name in another package does not pass the allowlist', () => {
  const lookAlike = withPkg('<activity android:name="com.evil.MainActivity" android:exported="true"/>');
  assert.deepEqual((unexpectedExported(lookAlike) as { name: string }[]).map((c) => c.name), ['com.evil.MainActivity']);
  const own = withPkg('<activity android:name="com.example.app.MainActivity" android:exported="true"/><activity android:name=".MainActivity" android:exported="true"/>');
  assert.deepEqual(unexpectedExported(own), []);
});

const script = fileURLToPath(new URL('../scripts/check-merged-manifest.mjs', import.meta.url));
function run(manifest: string | null, variant = 'release') {
  const root = mkdtempSync(join(tmpdir(), 'manifest-'));
  try {
    if (manifest !== null) {
      const dir = join(root, 'android/app/build/intermediates/merged_manifest', variant);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'AndroidManifest.xml'), manifest);
    }
    return spawnSync(process.execPath, [script, variant], { cwd: root, encoding: 'utf8' }).status;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('the script exits 0 for a clean release manifest', () => {
  assert.equal(run(withPkg('<activity android:name=".MainActivity" android:exported="true"/>')), 0);
});

test('the script fails closed and on each new failure', () => {
  assert.equal(run(null), 1, 'missing manifest');
  assert.equal(run(withPkg('<service android:name="com.example.Open" android:exported="true"/>')), 1, 'unlisted export');
  assert.equal(run(withPkg('<receiver android:name="com.example.Rx"><intent-filter><action android:name="x"/></intent-filter></receiver>')), 1, 'intent filter, no exported');
  assert.equal(run('<manifest package="com.example.app"><application android:debuggable="true"/></manifest>'), 1, 'debuggable');
  assert.equal(run(withPkg('<service android:name="com.google.android.datatransport.runtime.backends.TransportBackendDiscovery" android:exported="false"/>')), 1, 'datatransport');
});
