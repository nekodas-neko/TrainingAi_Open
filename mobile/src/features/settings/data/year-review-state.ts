export type YearReviewView = 'ready' | 'signed-out' | 'failed' | 'loading';

/**
 * What Your Year draws. Saved data always wins, so a repeat visit never shows the skeleton; with
 * nothing saved, signed out and a failed read each get a card with a way forward, and the
 * skeleton is only for a first look that is still on its way.
 */
export function yearReviewView({
  hasData,
  connected,
  error,
}: {
  hasData: boolean;
  connected: boolean;
  error: string | null | undefined;
}): YearReviewView {
  if (hasData) return 'ready';
  if (!connected) return 'signed-out';
  return error ? 'failed' : 'loading';
}
