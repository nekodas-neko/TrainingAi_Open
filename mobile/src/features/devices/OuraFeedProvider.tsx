import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type PropsWithChildren,
} from 'react';
import { useAccountContext } from '../account/AccountProvider';
import { useWorkoutResource } from '../workouts/data/WorkoutDataProvider';
import { ouraConnectionSpec, ouraFeedLastDataAt } from './data/oura';

// When Oura data last reached the server (#2861), for the quiet "Oura · updated 7:05 am" line on the
// Readiness and Sleep cards. Read from the connection status the Devices screen shows; null when
// Oura is not connected, nothing has arrived, or the status could not be read.
//
// #3794: a connection Oura stopped sharing (`reauthRequired`) still answers `lastDataAt`, and it is
// kept: that is exactly when the line has to appear, showing the data going stale. Only the field's
// absence clears it, never the grant's state.
// The line appears three hours after the last data, so the clock only has to be roughly right.
const TICK_MS = 5 * 60 * 1000;

// #4467: the status is a five-minute view like any other. A return re-reads it only when it is older
// than that, the clock tick below sends nothing, and the Oura screen reads it again after a connect
// or disconnect so the line follows at once.
type Feed = { lastDataAt: string | null; now: number };
const Context = createContext<Feed>({ lastDataAt: null, now: 0 });

export function OuraFeedProvider({ children }: PropsWithChildren) {
  const { dataReader } = useAccountContext();
  const connection = useWorkoutResource(ouraConnectionSpec, dataReader !== null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []);
  // A failed read keeps what was known: offline must not make old data look new, or the reverse.
  const lastDataAt = dataReader ? (ouraFeedLastDataAt(connection.data) ?? null) : null;
  const value = useMemo(() => ({ lastDataAt, now }), [lastDataAt, now]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useOuraFeed() {
  return useContext(Context);
}
