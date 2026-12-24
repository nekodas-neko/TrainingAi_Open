import { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { deviceHealthGranted } from '../../../integrations/device-health/granted';
import { useScaleSession } from '../../devices/scale/ScaleProvider';
import { useStrapSession } from '../../devices/strap/StrapProvider';
import { ouraAccountState, ouraConnectionSpec, ouraFeedLastDataAt, type OuraStatus } from '../../devices/data/oura';
import { useHealthClock, useHealthSelector } from '../../health/data/HealthDataProvider';
import { useAppleImportSelector, useAppleSleep } from '../../health/HealthProvider';
import { bodyOverviewSpec, zoneSpec } from '../../health/data/models';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { anySourceConnected, everHadReading } from './energy-source';

/** `null` for an answer that has not come or cannot be read. */
function ringState(answer: unknown): boolean | null {
  const status = answer as Partial<OuraStatus> | null;
  if (!status || typeof status.connected !== 'boolean') return null;
  return ouraAccountState(status as OuraStatus) !== 'not_connected';
}

function useHealthPermission() {
  const [granted, setGranted] = useState<boolean | null>(null);
  useEffect(() => {
    let current = true;
    const read = () =>
      void deviceHealthGranted().then(
        (value) => current && setGranted(value),
        () => current && setGranted(null),
      );
    read();
    // Permission is given in another app's screen.
    const listener = AppState.addEventListener('change', (state) => state === 'active' && read());
    return () => {
      current = false;
      listener.remove();
    };
  }, []);
  return granted;
}

type Paired = { ready: boolean; paired: unknown };
/** Whether a strap or scale is remembered; the live readings it publishes change nothing here. */
type Session = { subscribe(listener: () => void): () => void; getSnapshot(): Paired } | null;
const noSubscribe = () => () => {};
function usePaired(session: Session) {
  const read = () => {
    const state = session?.getSnapshot();
    return state?.ready ? !!state.paired : null;
  };
  return useSyncExternalStore(session?.subscribe ?? noSubscribe, read, read);
}

/**
 * True only once it is known that nothing is connected and no reading has ever arrived. A scale
 * feeds Energy and no heart-rate card, so only Energy counts it.
 */
function useNothingEver(withScale: boolean) {
  const connection = useWorkoutResource(ouraConnectionSpec);
  const importReady = useAppleImportSelector((state) => state.ready);
  // `needsPermission` is the Android import's; Apple's has none.
  const importing = useAppleImportSelector(
    (state) => state.enabled && !(state as { needsPermission?: boolean }).needsPermission,
  );
  const granted = useHealthPermission();
  const strap = usePaired(useStrapSession());
  const scale = usePaired(useScaleSession());
  const nights = useHealthSelector((state) => state.sleep);
  const phoneNights = useAppleSleep().nights;
  const connected = anySourceConnected({
    ring: ringState(connection.data),
    healthApp: !importReady ? null : importing ? true : granted,
    strap,
    scale: withScale ? scale : false,
  });
  // A year of figures is read only for someone with nothing connected.
  const { today } = useHealthClock();
  const overview = useWorkoutResource(bodyOverviewSpec(today), connected === false);
  if (connected !== false) return false;
  return (
    everHadReading({
      nights: nights && [...nights, ...phoneNights],
      overview: overview.data,
      feedLastDataAt: ouraFeedLastDataAt(connection.data),
    }) === false
  );
}

export function useNoEnergySource() {
  return useNothingEver(true);
}

/**
 * True only once it is known that no ring, strap or health app is connected, no heart or sleep
 * reading is on file, and the server answers that no heart rate from anywhere is recorded (#4417).
 * A read that failed or has not answered leaves it false.
 */
export function useNoHeartSource() {
  const nothing = useNothingEver(false);
  const { today } = useHealthClock();
  // The same week Time in zones asks for, so the two share one read.
  const zones = useWorkoutResource(zoneSpec(shiftDateStr(today, -6), today), nothing);
  return nothing && zones.data?.hasHrSource === false;
}
