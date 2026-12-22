import { useCallback, useEffect, useMemo } from 'react';
import { AppState } from 'react-native';
import { useLocalStorage } from '../../../core/storage/StorageProvider';
import { useAccountContext } from '../../account/AccountProvider';
import { keepResult, pruneKept, type KeptResult } from './rep-check-kept';

function useScoped() {
  const storage = useLocalStorage();
  const connection = useAccountContext().dataReader;
  return useMemo(() => (connection ? storage.account(connection.origin, connection.userId) : null), [storage, connection]);
}

/** Keeps one result's numbers. Rejects when nothing could be written. */
export function useKeepRepCheck() {
  const scoped = useScoped();
  return useCallback(
    (entry: KeptResult) => (scoped ? keepResult(scoped, entry) : Promise.reject(new Error('signed out'))),
    [scoped],
  );
}

/**
 * Mounted by the host beside every open screen, so kept numbers leave the phone after their 14 days whether or
 * not the Trial is ever opened again, or is switched off. Looked at on start and each return to the app.
 */
export function RepCheckNumbersPruner() {
  const scoped = useScoped();
  useEffect(() => {
    if (!scoped) return;
    // A failed look leaves them for the next one.
    const look = () => void pruneKept(scoped, Date.now()).catch(() => undefined);
    look();
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') look();
    });
    return () => listener.remove();
  }, [scoped]);
  return null;
}
