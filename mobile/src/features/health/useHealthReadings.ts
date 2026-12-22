import { useCallback, useMemo, useState } from 'react';
import { readHealthSnapshot } from '../../integrations/device-health/readHealth';
import { sampleSnapshot } from './sample';
import type { HealthSnapshot } from './types';

export function useHealthReadings(timezone?: string) {
  const [snapshot, setSnapshot] = useState<HealthSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // #4341: stable between renders (they change only with the timezone), so the provider's context
  // value can be memoised on them.
  const connect = useCallback(async (
    afterRead?: (snapshot: HealthSnapshot | null, error: string | null) => Promise<void>,
  ) => {
    setBusy(true);
    setError(null);
    try {
      const readings = await readHealthSnapshot(timezone);
      setSnapshot(readings);
      await afterRead?.(readings, null);
      return readings;
    } catch (error) {
      const failure =
        error instanceof Error ? error.message : 'Unable to read device health data.';
      setError(failure);
      await afterRead?.(null, failure);
      return null;
    } finally {
      setBusy(false);
    }
  }, [timezone]);
  const clear = useCallback(() => {
    setSnapshot(null);
    setError(null);
  }, []);
  const loadSample = useCallback(() => {
    setSnapshot(sampleSnapshot());
    setError(null);
  }, []);
  return useMemo(
    () => ({ snapshot, busy, error, connect, clear, loadSample }),
    [snapshot, busy, error, connect, clear, loadSample],
  );
}
