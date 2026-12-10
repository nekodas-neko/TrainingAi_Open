import { Platform } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import type { AccountConnection } from '../../features/account/session';
import {
  clearFinishedExports,
  isExportFile,
  shareAccountExport as run,
  type ExportPorts,
} from './account-export-core';

const ports: ExportPorts = {
  createFile: (name) => new File(Paths.cache, name),
  listOldExports: () =>
    new Directory(Paths.cache)
      .list()
      .filter((entry): entry is File => entry instanceof File && isExportFile(entry.name)),
  isSharingAvailable: () => Sharing.isAvailableAsync(),
  share: (uri) =>
    Sharing.shareAsync(uri, {
      mimeType: 'application/x-ndjson',
      ...(Platform.OS === 'ios' ? { UTI: 'public.json' } : {}),
      dialogTitle: 'Export my data',
    }),
};

export function shareAccountExport(connection: AccountConnection) {
  return run(connection, ports);
}
/** Clears finished exports left in the cache; called at launch and when the account changes. */
export function clearAccountExports() {
  try {
    clearFinishedExports(ports);
  } catch {}
}
