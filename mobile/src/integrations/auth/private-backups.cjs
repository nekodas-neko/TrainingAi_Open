const { mkdirSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
// #4904: app backup is off, and nothing of the app goes to a cloud backup or a device-to-device
// transfer. `allowBackup="false"` alone leaves the transfer on for some Android 12+ phones, so the
// rules also exclude every storage domain whole.
// Device-protected storage has its own domains; there is none for external storage.
const domains = [
  'root', 'file', 'database', 'sharedpref', 'external',
  'device_root', 'device_file', 'device_database', 'device_sharedpref',
];
const exclusions = [
  ...domains.map((domain) => [domain, '.']),
  // Named as well, though `.` already covers them: native-release.yml requires each of these in the
  // built APK.
  ['root', 'app_webview'],
  // The health database: expo-sqlite opens fitnessai.sqlite (and its -wal and -shm) in
  // filesDir/SQLite. The owner chose to keep it out of Google backups.
  ['file', 'SQLite'],
  // Downloaded map tiles show where routes ran (features/activities/data/map-tiles.ts).
  ['file', 'osm-tiles'],
  ['sharedpref', 'oura_ble.xml'],
  ['sharedpref', 'SecureStore'],
  ['sharedpref', 'SecureStore.xml'],
  ['sharedpref', 'trainingai_home_widgets.xml'],
  ['sharedpref', 'workout-status.xml'],
  // What the Capacitor app leaves behind when the native app installs over it (#3728). Both sit
  // in databases/: its health store (@capacitor-community/sqlite names `trainingai` as
  // trainingaiSQLite.db, unencrypted) and the ring's raw archive. The native app never opens
  // them, and they stay on the phone until the rollback window closes. Each SQLite side file is
  // its own path.
  ...['trainingaiSQLite.db', 'oura_raw.db'].flatMap((name) =>
    ['', '-journal', '-wal', '-shm'].map((suffix) => ['database', `${name}${suffix}`]),
  ),
];
const xml = exclusions
  .map(([domain, path]) => `    <exclude domain="${domain}" path="${path}" />`)
  .join('\n');
module.exports = function withPrivateBackups(config) {
  // Required here, not at the top: the release workflow's checks load `exclusions` from this file
  // on a runner with no packages installed (#3947).
  const { withAndroidManifest, withDangerousMod, AndroidConfig } = require('expo/config-plugins');
  // Expo's own mod writes android:allowBackup from this, `true` when unset.
  config.android = { ...config.android, allowBackup: false };
  config = withAndroidManifest(config, (mod) => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults);
    app.$['android:allowBackup'] = 'false';
    app.$['android:fullBackupContent'] = '@xml/trainingai_backup_rules';
    app.$['android:dataExtractionRules'] = '@xml/trainingai_data_extraction_rules';
    return mod;
  });
  return withDangerousMod(config, [
    'android',
    (mod) => {
      const directory = join(mod.modRequest.platformProjectRoot, 'app/src/main/res/xml');
      mkdirSync(directory, { recursive: true });
      writeFileSync(
        join(directory, 'trainingai_backup_rules.xml'),
        `<?xml version="1.0" encoding="utf-8"?>\n<full-backup-content>\n${xml}\n</full-backup-content>\n`,
      );
      writeFileSync(
        join(directory, 'trainingai_data_extraction_rules.xml'),
        `<?xml version="1.0" encoding="utf-8"?>\n<data-extraction-rules>\n  <cloud-backup>\n${xml}\n  </cloud-backup>\n  <device-transfer>\n${xml}\n  </device-transfer>\n</data-extraction-rules>\n`,
      );
      return mod;
    },
  ]);
};
module.exports.exclusions = exclusions;
