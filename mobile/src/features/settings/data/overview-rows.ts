import {
  rowsFromMeasuredLatest,
  type MeasuredLatest,
} from '@trainingai/shared/profile/measured-overview';

type Dated = { date: string };
/**
 * The body rows the two profile screens read, by date: what the server's compact overview stands
 * for, with this phone's own newest rows laid over it (#4481). `fallback` is what a screen shows
 * when the server could not read the history (`measuredLatest` is null): the profile overview shows
 * the 7 recent rows, the details screen nothing.
 */
export function overviewRowsByDate<T extends Dated>(
  measured: (Omit<MeasuredLatest, 'window'> & { window: readonly Dated[] }) | null | undefined,
  local: readonly T[],
  fallback: readonly T[] = [],
): Map<string, T> {
  const base = measured
    ? (rowsFromMeasuredLatest(measured as unknown as MeasuredLatest) as unknown as T[])
    : measured === null
      ? fallback
      : [];
  const rows = new Map<string, T>(base.map((x) => [x.date, x]));
  for (const row of local) rows.set(row.date, row);
  return rows;
}
