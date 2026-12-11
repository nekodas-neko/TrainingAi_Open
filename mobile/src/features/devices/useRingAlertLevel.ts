import { useEffect, useState } from 'react';
import { useLocalStorage } from '../../core/storage/StorageProvider';
import { DEFAULT_RING_ALERT, RING_ALERT_KEY, onRingAlertSaved, parseRingAlert } from './data/ring-battery';

/** The person's own low-battery alert level (#4241): what the ring's battery is judged against. */
export function useRingAlertLevel() {
  const storage = useLocalStorage().device();
  const [level, setLevel] = useState(DEFAULT_RING_ALERT.level);
  useEffect(() => {
    let live = true;
    const read = () =>
      void storage
        .get(RING_ALERT_KEY)
        .catch(() => null)
        .then((raw) => live && setLevel(parseRingAlert(raw).level));
    read();
    const stop = onRingAlertSaved(read);
    return () => {
      live = false;
      stop();
    };
  }, [storage]);
  return level;
}
