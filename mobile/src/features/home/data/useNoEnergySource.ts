import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { deviceHealthGranted } from '../../../integrations/device-health/granted';
import { useScale } from '../../devices/scale/ScaleProvider';
import { useStrap } from '../../devices/strap/StrapProvider';
import { ouraAccountState, ouraConnectionSpec, ouraFeedLastDataAt, type OuraStatus } from '../../devices/data/oura';
import { useHealthClock, useHealthSelector } from '../../health/data/HealthDataProvider';
import { useAppleImport, useAppleSleep } from '../../health/HealthProvider';
import { bodyOverviewSpec } from '../../health/data/models';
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

/** True only once it is known that nothing is connected and no reading has ever arrived. */
export function useNoEnergySource() {
  const connection = useWorkoutResource(ouraConnectionSpec);
  const imported = useAppleImport();
  const granted = useHealthPermission();
  const strap = useStrap().state;
  const scale = useScale().state;
  const nights = useHealthSelector((state) => state.sleep);
  const phoneNights = useAppleSleep().nights;
  const connected = anySourceConnected({
    ring: ringState(connection.data),
    healthApp: !imported.ready
      ? null
      : imported.enabled && !imported.needsPermission
        ? true
        : granted,
    strap: strap.ready ? !!strap.paired : null,
    scale: scale.ready ? !!scale.paired : null,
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
