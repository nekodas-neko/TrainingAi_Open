import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import test from 'node:test';
import { backupProblems, excludedPaths, section } from '../scripts/verify-release-apk.mjs';

// #4904 item 4: nothing of the app goes to a cloud backup or a device-to-device transfer.
const require = createRequire(import.meta.url);
const plugins = require.resolve('expo/config-plugins');

const DOMAINS = [
  'root', 'file', 'database', 'sharedpref', 'external',
  'device_root', 'device_file', 'device_database', 'device_sharedpref',
];

/** Runs the plugin's two mods against a bare manifest and a temporary project directory. */
async function generated() {
  const withPrivateBackups = require('../src/integrations/auth/private-backups.cjs');
  const directory = mkdtempSync(join(tmpdir(), 'backup-rules-'));
  try {
    const config = withPrivateBackups({ name: 'x', slug: 'x', android: { package: 'com.example.app' } });
    const manifest = await config.mods.android.manifest({
      ...config,
      modRequest: { platform: 'android', platformProjectRoot: directory, nextMod: async (value: unknown) => value },
      modResults: { manifest: { $: {}, application: [{ $: { 'android:name': '.MainApplication', 'android:allowBackup': 'true' } }] } },
    });
    await config.mods.android.dangerous({
      ...config,
      modRequest: { platform: 'android', platformProjectRoot: directory, nextMod: async (value: unknown) => value },
      modResults: null,
    });
    const xml = (name: string) => readFileSync(join(directory, 'app/src/main/res/xml', name), 'utf8');
    return {
      config,
      application: manifest.modResults.manifest.application[0].$ as Record<string, string>,
      full: xml('trainingai_backup_rules.xml'),
      extraction: xml('trainingai_data_extraction_rules.xml'),
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test('app backup is off in the config and in the manifest', async () => {
  assert.ok(plugins);
  const { config, application } = await generated();
  assert.equal(config.android.allowBackup, false);
  assert.equal(application['android:allowBackup'], 'false');
  const app = JSON.parse(readFileSync(new URL('../app.json', import.meta.url), 'utf8'));
  assert.equal(app.expo.android.allowBackup, false);
});

// allowBackup="false" does not stop a device-to-device transfer on every Android 12+ phone; the rules do.
test('every storage domain is excluded whole, from cloud backup and device transfer alike', async () => {
  const { full, extraction } = await generated();
  for (const [label, xml] of [
    ['full-backup-content', full],
    ['cloud-backup', section(extraction, 'cloud-backup')],
    ['device-transfer', section(extraction, 'device-transfer')],
  ]) {
    const listed = excludedPaths(xml);
    for (const domain of DOMAINS) assert.ok(listed.includes(`${domain}:.`), `${label} leaves ${domain} in`);
    assert.doesNotMatch(xml, /<include\b/, `${label} includes something`);
  }
});

test('the release APK check refuses a build that leaves backup on', () => {
  const rules = '<application android:fullBackupContent="@xml/a" android:dataExtractionRules="@xml/b"';
  const check = (manifest: string) =>
    backupProblems({ manifest, fullBackupXml: '', extractionXml: '', exclusions: [] });
  assert.deepEqual(check(`${rules} android:allowBackup="false">`), []);
  assert.equal(check(`${rules} android:allowBackup="true">`).length, 1);
  assert.equal(check(`${rules}>`).length, 1);
});
