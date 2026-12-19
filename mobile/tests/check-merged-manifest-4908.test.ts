import assert from 'node:assert/strict';
import { test } from 'node:test';
import { components, telemetryLeft, TELEMETRY_COMPONENTS } from '../scripts/check-merged-manifest.mjs';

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
