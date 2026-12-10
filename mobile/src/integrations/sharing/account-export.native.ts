import { Platform } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import type { AccountConnection } from '../../features/account/session';
import {
  EXPORT_PREFIX,
  clearOldExports,
  shareAccountExport as run,
  type ExportPorts,
} from './account-export-core';

const ports: ExportPorts = {
  createFile: (name) => new File(Paths.cache, name),
  listOldExports: () =>
    new Directory(Paths.cache)
      .list()
      .filter((entry): entry is File => entry instanceof File && entry.name.startsWith(EXPORT_PREFIX)),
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
/** Clears an export a past run left in the cache; safe to call at launch. */
export function clearAccountExports() {
  try {
    clearOldExports(ports);
  } catch {}
}
