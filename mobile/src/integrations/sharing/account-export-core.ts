import type { AccountConnection } from '../../features/account/session';

/** Export files live in the cache under this name; the prefix is how an older one is found. */
export const EXPORT_PREFIX = 'trainingai-export-';

export type ExportFile = {
  readonly uri: string;
  readonly name: string;
  readonly exists: boolean;
  create(): void;
  open(): { writeBytes(bytes: Uint8Array): void; close(): void };
  delete(): void;
};
export type ExportPorts = {
  /** A new file in the cache. */
  createFile(name: string): ExportFile;
  /** Every export file a past run left in the cache. */
  listOldExports(): ExportFile[];
  isSharingAvailable(): Promise<boolean>;
  share(uri: string): Promise<void>;
};

/** Whether a cache file is one of ours: the prefix and the extension, so nothing else there can match. */
export const isExportFile = (name: string) => name.startsWith(EXPORT_PREFIX) && name.endsWith('.ndjson');

/** Removes export files an earlier run left behind. One that cannot be removed is skipped. */
export function clearOldExports(ports: Pick<ExportPorts, 'listOldExports'>) {
  for (const old of ports.listOldExports()) {
    try {
      if (old.exists && isExportFile(old.name)) old.delete();
    } catch {}
  }
}

// The export in flight, if any. One at a time: a second tap joins the first, and the clean-up at
// launch or on an account change leaves the file being written alone.
let running: Promise<void> | null = null;

/**
 * Clears finished exports left in the cache: at launch and whenever the signed-in account changes,
 * so one person's export is not sitting on the phone for the next. Does nothing while an export is
 * being written; that export removes its own file if it fails.
 */
export function clearFinishedExports(ports: Pick<ExportPorts, 'listOldExports'>) {
  if (running) return;
  try {
    clearOldExports(ports);
  } catch {}
}

/**
 * #4483. The file is deleted when the export or the share fails, never straight after a share that
 * worked: on Android `shareAsync` resolves when the chooser closes, and the app the person picked
 * may still be reading the file through its content URI. The next export, or the next launch,
 * clears it instead.
 */
export function shareAccountExport(connection: AccountConnection, ports: ExportPorts) {
  if (running) return running;
  const run = exportAndShare(connection, ports).finally(() => {
    if (running === run) running = null;
  });
  running = run;
  return run;
}

async function exportAndShare(connection: AccountConnection, ports: ExportPorts) {
  if (!connection.streamExport) {
    throw new Error('Sign in again to export your account.');
  }
  clearOldExports(ports);
  const file = ports.createFile(`${EXPORT_PREFIX}${Date.now()}.ndjson`);
  file.create();
  const handle = file.open();
  let tail = '';
  try {
    await connection.streamExport(async (bytes) => {
      handle.writeBytes(bytes);
      tail = (tail + String.fromCharCode(...bytes.slice(-2048))).slice(-2048);
    });
    handle.close();
    // A stream that ends early still ends cleanly; only the server's closing line says it was all sent.
    const last = tail.trim().split('\n').at(-1);
    let complete = false;
    try {
      complete = !!last && JSON.parse(last)._complete === true;
    } catch {}
    if (!complete) {
      throw new Error('The export did not complete. Retry when connected.');
    }
    if (!(await ports.isSharingAvailable())) {
      throw new Error('Sharing is unavailable on this device.');
    }
    await ports.share(file.uri);
  } catch (error) {
    try {
      handle.close();
    } catch {}
    try {
      if (file.exists) file.delete();
    } catch {}
    throw error;
  }
}
