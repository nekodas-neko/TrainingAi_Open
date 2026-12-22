// Stand-ins for what HealthProvider and its two readings hooks import (#4341). The import hook is a
// real piece of React state, so a test can tick it and re-render the provider, as an import does.
import { useCallback, useMemo, useState } from 'react';

export const control: {
  tickImport: () => void;
  setSleepNights: () => void;
  importStore: object | null;
} = {
  tickImport: () => {},
  setSleepNights: () => {},
  // A store a test publishes from (#4708); null keeps the original stand-in.
  importStore: null,
};
export const useLocalStorage = () => ({ account: () => ({}), device: () => stored });
const stored = {
  get: async () => null,
  set: async () => {},
  remove: async () => {},
};
export const useAccountContext = () => ({ dataReader: null });
export const useWorkoutContext = () => ({ timezone: 'Australia/Brisbane' });
export const emptyAppleImport = {
  ready: false,
  busy: false,
  error: null,
  pending: 0,
  enabled: false,
  completed: null,
  skipped: 0,
};
export function useDeviceHealthImport() {
  const [pending, setPending] = useState(0);
  control.tickImport = () => setPending((n) => n + 1);
  // Memoised as the real hook is (#4341): a new refresh each render would re-render the readings.
  const refresh = useCallback(async () => {}, []);
  return useMemo(() => ({ ...emptyAppleImport, pending, store: control.importStore, refresh }), [pending, refresh]);
}
// readHealth / readSleep / platform / reporting
export const readHealthSnapshot = async () => null;
export const nights: { date: string }[] = [];
export const readDeviceSleep = async () => nights;
export const deviceHealthName = 'Health Connect';
export const failureNotice = (notice: string) => notice;
