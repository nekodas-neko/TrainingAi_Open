import { useEffect, useState } from 'react';
import { useLocalStorage } from '../../core/storage/StorageProvider';
import { deviceAlert } from '../../integrations/notifications/platform';
import { useAccountContext } from '../account/AccountProvider';
import { useWorkoutResource } from '../workouts/data/WorkoutDataProvider';
import { ringBatterySpec } from '../health/data/body-models';
import {
  RING_ALERT_KEY,
  checkRingAlert,
  onRingAlertSaved,
  parseRingAlert,
} from './data/ring-battery';

/**
 * The ring's low-battery alert (#3069). The reading reaches the server with the Oura app's sync and
 * this phone learns of it when it asks, so the alert fires when the app is open or comes back to the
 * foreground and finds a low reading: once per low spell, at the level the owner set.
 *
 * With the alert off the reading is not watched or read here at all. With it on, the reading is
 * watched like any visible view, so a return re-reads it through its own five-minute life instead
 * of forcing a read on every return (#4467).
 */
export function RingBatteryAlerts() {
  const connected = useAccountContext().dataReader !== null;
  const storage = useLocalStorage().device();
  const [alertOn, setAlertOn] = useState(false);
  useEffect(() => {
    let live = true;
    const read = () =>
      void storage
        .get(RING_ALERT_KEY)
        .catch(() => null)
        .then((raw) => live && setAlertOn(parseRingAlert(raw).enabled));
    read();
    const stop = onRingAlertSaved(read);
    return () => {
      live = false;
      stop();
    };
  }, [storage]);
  return connected && alertOn ? <WatchRingBattery /> : null;
}

function WatchRingBattery() {
  const battery = useWorkoutResource(ringBatterySpec);
  const storage = useLocalStorage().device();
  const latest = battery.data?.latest ?? null;
  // The effect reads these three fields, so it re-runs when one changes and not on a new `latest` object.
  const tsMs = latest?.tsMs,
    percent = latest?.percent,
    charging = latest?.charging;
  useEffect(() => {
    if (tsMs === undefined || percent === undefined) return;
    let live = true;
    void (async () => {
      const settings = parseRingAlert(await storage.get(RING_ALERT_KEY).catch(() => null));
      const verdict = checkRingAlert(settings, {
        percent,
        charging: charging === true,
        ageMinutes: (Date.now() - tsMs) / 60_000,
      });
      if (!live) return;
      if (verdict.settings.fired !== settings.fired)
        await storage.set(RING_ALERT_KEY, JSON.stringify(verdict.settings)).catch(() => undefined);
      if (verdict.notify)
        await deviceAlert(
          'Oura ring battery low',
          `${Math.round(percent)}% left. Put it on the charger.`,
        ).catch(() => undefined);
    })();
    return () => {
      live = false;
    };
  }, [tsMs, percent, charging, storage]);
  return null;
}
