import { metricValue } from './models';

/**
 * One tile of the day screen's score row. A day that was not scored says so, in muted text,
 * instead of a coloured dash that reads as a zero. `missing` is what the tile says when there is
 * nothing to show ("No score" for a score, "No reading" for resting heart rate, which is a
 * measurement and not a score).
 */
export function dayScoreTile(
  value: unknown,
  missing: string,
): { text: string; muted: boolean } {
  const text = metricValue(value);
  return text === '—' ? { text: missing, muted: true } : { text, muted: false };
}

/**
 * Whether the day has an answer to show. A day that has loaded once keeps its figures while a
 * later refresh runs or fails (the status icon reports the failure); only a day with nothing
 * loaded yet, or whose first load failed, is unsettled.
 */
export function dayScoresSettled(state: { data: unknown; loading?: boolean; error?: unknown }): boolean {
  return state.data != null;
}

/** The day screen's four tiles, in order, each already worded: a figure, or what is missing in its own words. */
export function dayScoreRows(
  data:
    | {
        scores?: { readiness?: unknown; sleep?: unknown; activity?: unknown } | null;
        bodyMeta?: { restingHeartRate?: unknown } | null;
      }
    | null
    | undefined,
  /** False while the day is loading or its load failed: every tile is a bare dash, never a statement. */
  settled = true,
): { label: 'Readiness' | 'HR' | 'Sleep' | 'Activity'; text: string; muted: boolean }[] {
  if (!settled) {
    return (['Readiness', 'HR', 'Sleep', 'Activity'] as const).map((label) => ({ label, text: '—', muted: true }));
  }
  return [
    { label: 'Readiness' as const, ...dayScoreTile(data?.scores?.readiness, 'No score') },
    { label: 'HR' as const, ...dayScoreTile(data?.bodyMeta?.restingHeartRate, 'No reading') },
    { label: 'Sleep' as const, ...dayScoreTile(data?.scores?.sleep, 'No score') },
    { label: 'Activity' as const, ...dayScoreTile(data?.scores?.activity, 'No score') },
  ];
}
