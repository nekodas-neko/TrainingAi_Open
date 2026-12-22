import {
  rowsFromMeasuredLatest,
  type MeasuredLatest,
} from '@trainingai/shared/profile/measured-overview';

type Dated = { date: string };
/**
 * The body rows the two profile screens read, by date: what the server's compact overview stands
 * for, with this phone's own rows laid over it (#4481). `fallback` is what a screen shows when the
 * answer carries no compact overview (the server could not read the history, or is a build from
 * before it): the profile overview shows the 7 recent rows, the details screen nothing.
 *
 * Inside the recent week a local row replaces the server's row for that day, as it always has. A
 * local row OLDER than the week (a change still waiting to upload after eight days or more) is laid
 * over field by field instead: the server's row for that day is not a whole row here, only the
 * metrics whose newest older value falls on it, and replacing it would drop those figures from the
 * screen. The local row's own values still win.
 */
export function overviewRowsByDate<T extends Dated>(
  measured: (Omit<MeasuredLatest, 'window'> & { window: readonly Dated[] }) | null | undefined,
  local: readonly T[],
  fallback: readonly T[] = [],
): Map<string, T> {
  const base = measured
    ? (rowsFromMeasuredLatest(measured as unknown as MeasuredLatest) as unknown as T[])
    : fallback;
  const rows = new Map<string, T>(base.map((x) => [x.date, x]));
  for (const row of local) {
    const under = measured && row.date < measured.windowFrom ? rows.get(row.date) : undefined;
    rows.set(row.date, under ? ({ ...under, ...present(row) } as T) : row);
  }
  return rows;
}

/** A row's fields that hold something: a null or missing field says nothing about the metric. */
function present<T extends object>(row: T): Partial<T> {
  return Object.fromEntries(Object.entries(row).filter(([, value]) => value != null)) as Partial<T>;
}
