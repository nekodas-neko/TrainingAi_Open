// Which saved views are dated, and which saved copies are dead (#4490). One place, so what may be
// deleted from the phone is read in one list. Everything here is opt-in: a view that is on no list
// is never swept.

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Views keyed by a `partition` date (a day, or a week's first day). After one is saved, its copies
 * for earlier dates are removed. Each is read only under the clock's own date: `today` from
 * `useHealthClock`, or the week before it for the digest (`HomeBanners`, `AlertNavigation`).
 */
const SWEPT_BY_PARTITION = new Set([
  "/api/body-metadata",
  "/api/readiness-score",
  "/api/health/trends",
  "/api/next-session",
  "/api/cardio-week",
  "/api/running-plan",
  "/api/activity-detection/walks",
  "/api/oura/stats",
  "/api/weekly-digest",
]);

/** Views keyed by a date inside their query. */
const SWEPT_BY_QUERY_DATE: Record<string, string> = {
  "/api/sleep-sessions": "to",
};

/**
 * Views that stay however old they are, with the reason. A sweep refuses these paths even if one is
 * added to a list above.
 */
export const KEPT_VIEWS: Record<string, string> = {
  // "Restore from cloud" fills these so past days open offline (`history-domains.ts`).
  "/api/day-log": "restored history",
  "/api/calendar-data": "restored history",
  "/api/streak-data": "restored history",
  "/api/strength-trend": "restored history",
  "/api/personal-records": "restored history",
  "/api/weights-summary": "restored history",
  "/api/progress-summary": "restored history",
  "/api/activity-logs": "restored history",
  // `EndOfDaySheet` reads this for the day it is opened on, which can be a past day.
  "/api/body-battery": "read for a past day by the end-of-day sheet",
  // `WorkoutEnergy` reads this for the day of the workout it shows.
  "/api/training-stress": "read for the day of a past workout",
};

export type SavedViewIdentity = Pick<
  { path: string; query?: Record<string, string>; partition?: string },
  "path" | "query" | "partition"
>;

const entriesOf = (query?: Record<string, string>) =>
  Object.entries(query ?? {}).sort(([a], [b]) => a.localeCompare(b));

function parseKey(
  entryKey: string,
): [string, [string, string][], string | undefined, number] | null {
  try {
    const parts = JSON.parse(entryKey) as unknown;
    if (!Array.isArray(parts) || (parts.length !== 2 && parts.length !== 3))
      return null;
    const [path, entries, partition] = parts as [unknown, unknown, unknown];
    if (typeof path !== "string" || !Array.isArray(entries)) return null;
    return [
      path,
      entries as [string, string][],
      partition as string | undefined,
      parts.length,
    ];
  } catch {
    return null;
  }
}

/** The prefix every saved copy of a path starts with, after `workout-resource.v1:`. */
export const pathPrefix = (path: string) => `[${JSON.stringify(path)},`;

/**
 * Of the saved entry keys of one path, those that are earlier dates of the same view as `spec`.
 * Never the spec's own date and never a later one: opening an old date must not delete a newer copy.
 */
export function staleCopies(
  spec: SavedViewIdentity,
  entryKeys: string[],
): string[] {
  if (spec.path in KEPT_VIEWS) return [];
  const own = entriesOf(spec.query);
  const stale: string[] = [];
  if (
    SWEPT_BY_PARTITION.has(spec.path) &&
    spec.partition !== undefined &&
    DATE.test(spec.partition)
  ) {
    for (const key of entryKeys) {
      const parsed = parseKey(key);
      if (!parsed) continue;
      const [path, entries, partition, length] = parsed;
      if (
        length === 3 &&
        path === spec.path &&
        JSON.stringify(entries) === JSON.stringify(own) &&
        typeof partition === "string" &&
        DATE.test(partition) &&
        partition < spec.partition
      ) {
        stale.push(key);
      }
    }
    return stale;
  }
  const param = SWEPT_BY_QUERY_DATE[spec.path];
  const date = param === undefined ? undefined : spec.query?.[param];
  if (
    param !== undefined &&
    date !== undefined &&
    DATE.test(date) &&
    spec.partition === undefined
  ) {
    const rest = JSON.stringify(own.filter(([name]) => name !== param));
    for (const key of entryKeys) {
      const parsed = parseKey(key);
      if (!parsed) continue;
      const [path, entries, , length] = parsed;
      const other = entries.find(([name]) => name === param)?.[1];
      if (
        length === 2 &&
        path === spec.path &&
        other !== undefined &&
        DATE.test(other) &&
        other < date &&
        JSON.stringify(entries.filter(([name]) => name !== param)) === rest
      ) {
        stale.push(key);
      }
    }
  }
  return stale;
}

/**
 * Saved views no screen reads any more, removed once per session in any date. Left behind by older
 * builds: the collection ladders before `fields=v2` (#4485), the plain body view the profile overview
 * replaced (#4481), and sleep sessions, which the health store fetches without saving. If a screen
 * starts reading one of these again, take it off this list.
 */
const RETIRED: {
  path: string;
  match: (entries: [string, string][], length: number) => boolean;
}[] = [
  {
    path: "/api/collection",
    match: (entries, length) => length === 2 && entries.length === 0,
  },
  {
    path: "/api/body-metadata",
    match: (entries, length) => length === 3 && entries.length === 0,
  },
  { path: "/api/sleep-sessions", match: () => true },
];
export const RETIRED_PATHS = RETIRED.map((view) => view.path);

export function retiredCopies(path: string, entryKeys: string[]): string[] {
  const view = RETIRED.find((candidate) => candidate.path === path);
  if (!view || path in KEPT_VIEWS) return [];
  return entryKeys.filter((key) => {
    const parsed = parseKey(key);
    return !!parsed && parsed[0] === path && view.match(parsed[1], parsed[3]);
  });
}
