import { useCallback, useState } from 'react';

/** The three views on More. */
export type MoreTab = 'setup' | 'profile' | 'friends';
/** An ask to show a view on More. The number makes a second ask for the same view a new one. */
export type MoreTabRequest = { tab: MoreTab; nonce: number } | null;

/**
 * Held by the app shell: a link cannot set More's view itself, it has to ask. An ask belongs to the
 * account it was made under, so More mounted again for another account opens on Setup.
 */
export function useMoreTabRequest(account: string) {
  const [held, setHeld] = useState<{ account: string; request: MoreTabRequest }>({ account, request: null });
  if (held.account !== account) setHeld({ account, request: null });
  const ask = useCallback(
    (tab: MoreTab) =>
      setHeld((now) => ({ ...now, request: { tab, nonce: (now.request?.nonce ?? 0) + 1 } })),
    [],
  );
  return { request: held.account === account ? held.request : null, ask };
}

/**
 * The view More shows: Setup, or the one asked for, also when the ask came before More was first
 * mounted. A new ask switches again, and the person can switch back as they like.
 */
export function useMoreTab(request: MoreTabRequest): [string, (tab: string) => void] {
  const [held, setHeld] = useState<{ tab: string; nonce: number }>({
    tab: request?.tab ?? 'setup',
    nonce: request?.nonce ?? 0,
  });
  const setTab = useCallback((tab: string) => setHeld((now) => ({ ...now, tab })), []);
  if (request && request.nonce !== held.nonce) setHeld({ tab: request.tab, nonce: request.nonce });
  return [held.tab, setTab];
}
