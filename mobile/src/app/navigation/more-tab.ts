import { useCallback, useEffect, useRef, useState } from 'react';

/** The two views on More. */
export type MoreTab = 'profile' | 'friends';
/** An ask to show a view on More. The number makes a second ask for the same view a new one. */
export type MoreTabRequest = { tab: MoreTab; nonce: number } | null;

/** Held by the app shell: More stays mounted, so a link cannot set its first view, it has to ask it to change. */
export function useMoreTabRequest() {
  const [request, setRequest] = useState<MoreTabRequest>(null);
  const ask = useCallback((tab: MoreTab) => setRequest((last) => ({ tab, nonce: (last?.nonce ?? 0) + 1 })), []);
  return { request, ask };
}

/**
 * The view More shows. It starts on Profile as before; a new ask switches to the asked view, and the person
 * can switch back as they like: nothing is asked again until the next ask.
 */
export function useMoreTab(request: MoreTabRequest): [string, (tab: string) => void] {
  const [tab, setTab] = useState<string>('profile');
  const applied = useRef(request?.nonce ?? 0);
  useEffect(() => {
    if (request && request.nonce !== applied.current) {
      applied.current = request.nonce;
      setTab(request.tab);
    }
  }, [request]);
  return [tab, setTab];
}
