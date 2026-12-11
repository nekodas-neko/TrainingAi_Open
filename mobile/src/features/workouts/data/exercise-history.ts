import { isEstimatedOneRm } from '@trainingai/shared/1rm';

/**
 * The entries an exercise's 1RM trend plots, oldest first. A deload log stores a 1RM of 0 (it is
 * not estimated at all), so it is left off, as the current app's exercise sheet does (#3666).
 */
export function oneRmTrendEntries<T extends { estimated1rm: number | null }>(
  entries: readonly T[],
): (T & { estimated1rm: number })[] {
  return entries
    .filter((entry): entry is T & { estimated1rm: number } => isEstimatedOneRm(entry.estimated1rm))
    .slice()
    .reverse();
}

/**
 * The note under the trend when the newest session is not on it (#4269). The history list is newest
 * first and carries every session, but the trend plots only sessions with a real estimate: a deload
 * stores 1RM 0 on purpose. Without a word the chart looks stale ("ends 23 Nov" next to a 2 Dec
 * session). Null when the newest session is plotted or there are no sessions.
 */
export function unplottedLatestReason(
  entries: readonly { estimated1rm: number | null; isDeload: boolean }[],
): 'deload' | 'no-estimate' | null {
  const latest = entries[0];
  if (!latest || isEstimatedOneRm(latest.estimated1rm)) {
    return null;
  }
  return latest.isDeload ? 'deload' : 'no-estimate';
}
