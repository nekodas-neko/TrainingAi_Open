import { useEffect } from 'react';

/**
 * For a part of a joined screen with its own read: asks again when the screen's pull to refresh bumps `token`.
 * The screen does not hold the read, so it cannot call `refresh` itself.
 */
export function useRefreshOn(token: number, refresh: () => void) {
  useEffect(() => {
    if (token > 0) refresh();
    // Only a new token asks again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);
}

/** The other way round: tells the screen whether this part is reading again, for its pull to refresh to show. */
export function useReportRefreshing(refreshing: boolean, report: (refreshing: boolean) => void) {
  useEffect(() => {
    report(refreshing);
    return () => report(false);
  }, [refreshing, report]);
}
