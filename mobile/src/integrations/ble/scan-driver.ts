import type { FoundDevice } from './types.ts';
import type { NativeScan } from './scan-hub.ts';

// The slice of react-native-ble-plx's manager the scanner uses, so tests can stand in for it.
export type ScanApi = {
  startDeviceScan(
    services: string[],
    options: Record<string, unknown>,
    listener: (
      error: { message: string } | null,
      device: {
        id: string;
        name: string | null;
        localName: string | null;
        rssi: number | null;
        serviceUUIDs: string[] | null;
      } | null,
    ) => void,
  ): Promise<void>;
  stopDeviceScan(): Promise<void>;
};

// Android registers a scanner a moment after `startScan` returns; a stop in that gap logs
// "stopLeScan(): May not registered yet" and can leave the scan running. So the driver runs one
// start or stop at a time, stops only a scan that has had time to register, and a start that a stop
// overtakes before it was sent is never sent.
export const SCAN_SETTLE_MS = 300;

type Want = {
  services: string[];
  lowLatency: boolean;
  onDevice: (device: FoundDevice & { services: string[] | null }) => void;
  onError: (message: string) => void;
};

export function createScanDriver(
  api: () => ScanApi,
  options: (lowLatency: boolean) => Record<string, unknown>,
  now: () => number = Date.now,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): NativeScan {
  let want: Want | null = null;
  let running: { want: Want; at: number } | null = null;
  let chain: Promise<void> = Promise.resolve();

  async function settle() {
    // Re-read `want` after each await: the hub may have changed its mind meanwhile.
    for (;;) {
      if (running && running.want !== want) {
        const wait = running.at + SCAN_SETTLE_MS - now();
        if (wait > 0) await sleep(wait);
        if (running.want === want) continue;
        running = null;
        // Through a promise so a synchronous throw from the BLE layer is caught too.
        await Promise.resolve()
          .then(() => api().stopDeviceScan())
          .catch(() => {});
        continue;
      }
      if (want && !running) {
        const started = want;
        running = { want: started, at: now() };
        await Promise.resolve()
          .then(() => api().startDeviceScan(started.services, options(started.lowLatency), (error, device) => {
            if (error) {
              started.onError(error.message);
              return;
            }
            if (device)
              started.onDevice({
                id: device.id,
                name: device.name ?? device.localName,
                rssi: device.rssi,
                services: device.serviceUUIDs,
              });
          }))
          .catch((error: unknown) => {
            if (running?.want === started) running = null;
            if (want === started) want = null; // the hub gives up on an error; do not retry
            started.onError(error instanceof Error ? error.message : 'Scanning failed.');
          });
        continue;
      }
      return;
    }
  }
  const run = () => {
    chain = chain.then(settle, settle);
  };

  return {
    start(services, lowLatency, onDevice, onError) {
      want = { services, lowLatency, onDevice, onError };
      run();
    },
    stop() {
      want = null;
      run();
    },
  };
}
