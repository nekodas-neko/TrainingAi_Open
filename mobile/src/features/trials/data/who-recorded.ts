import { normalizeDateParamIso, shiftDateStr } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { activityHistorySpec, sleepSpec } from '../../health/data/models';

/**
 * Who recorded what (#4871): for each kind of data, which source recorded it over the last 30 days, with counts. It reads
 * only the generic source stamps the phone's reads already carry, never a field of one source, and it ranks nothing.
 *
 * - Sleep: each night's `sourceLabel` (or the app names in `sources`), and `manualEntry` for a night typed by the person.
 * - Workouts: each logged activity's `source` stamp.
 * - Heart rate, steps and weight: the body reads the phone makes carry no source, so these say "source not on this
 *   phone" rather than guess. A kind where some rows carry a stamp and some do not counts the rest as "not named".
 */
export const WHO_DAYS = 30;
export const NOT_ON_PHONE = 'source not on this phone';
const TYPED = 'typed by you';
const NOT_NAMED = 'a source that isn’t named';

export const whoSleepSpec = sleepSpec;
export const whoActivitySpec = activityHistorySpec;

export type Night = {
  date: string;
  manualEntry?: boolean | null;
  sourceLabel?: string | null;
  sources?: readonly { name: string }[] | null;
};
export type Log = { date: string; source?: string | null };

export type SourceCount = { label: string; count: number };
export type KindRow = {
  kind: string;
  noun: [string, string];
  /** Whether the phone counts this kind at all (sleep and workouts); the others have no read to count. */
  counted: boolean;
  /** What was recorded in the window. */
  total: number;
  /** False when no row of this kind carries a source on the phone. */
  hasSource: boolean;
  counts: SourceCount[];
};

/**
 * The plain word for each source stamp the app writes (`HEALTH_SOURCES` in `@trainingai/shared/health/source-rank`).
 * A stamp is an id, never shown as written: one outside this list reads as "a source that isn't named", so no raw id,
 * account name or address can reach the screen (#4872 review).
 */
const KNOWN: Record<string, string> = {
  manual: TYPED,
  scale_ble: 'your scale',
  health_connect: 'Health Connect',
  health_connect_native: 'Health Connect',
  apple_health: 'Apple Health',
  oura_cloud: 'your ring',
  oura_ble: 'your ring',
};
const BLANK = new Set(['', 'unknown', 'null', 'undefined']);

/** The label a source stamp reads as: its plain word, "a source that isn't named" for any other stamp, or null for none. */
export function sourceName(raw: string | null | undefined): string | null {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (BLANK.has(text.toLowerCase())) return null;
  return KNOWN[text.toLowerCase()] ?? NOT_NAMED;
}

/**
 * An app's own name as the device reports it ("Samsung Health"), shown as written; anything that looks like an id or an
 * address rather than an app name reads as "a source that isn't named".
 */
export function appName(raw: string | null | undefined): string | null {
  const text = typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ') : '';
  if (BLANK.has(text.toLowerCase())) return null;
  const known = KNOWN[text.toLowerCase()];
  if (known) return known;
  const looksLikeId = /[@/\\:]|\d{4,}|^[\w.-]*[_.][\w.-]*$/.test(text) || text.length > 40;
  return looksLikeId ? NOT_NAMED : text;
}

export const whoWindow = (today: string) => ({ from: shiftDateStr(today, -(WHO_DAYS - 1)), to: today });

function tally(labels: readonly (string | null)[], kind: string, noun: [string, string]): KindRow {
  const named = labels.filter((l): l is string => l !== null);
  const counts = new Map<string, number>();
  for (const label of labels) {
    if (label === null && named.length === 0) continue;
    const key = label ?? NOT_NAMED;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return {
    kind,
    noun,
    counted: true,
    total: labels.length,
    hasSource: named.length > 0,
    counts: [...counts].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
  };
}

function nightLabel(night: Night): string | null {
  if (night.manualEntry === true) return TYPED;
  const labelled = appName(night.sourceLabel);
  if (labelled) return labelled;
  const names = [...new Set((night.sources ?? []).map((s) => appName(s.name)).filter((n): n is string => n !== null))];
  return names.length > 0 ? names.join(' and ') : null;
}

export type WhoView = { from: string; to: string; rows: KindRow[] };

export function whoView(nights: readonly Night[], logs: readonly Log[], today: string): WhoView {
  const { from, to } = whoWindow(today);
  const inWindow = <T extends { date: string }>(rows: readonly T[]) =>
    rows.filter((row) => {
      const date = normalizeDateParamIso(row.date);
      return !!date && date >= from && date <= to;
    });
  // One night for a date: the first row of it.
  const seen = new Set<string>();
  const oneEach = inWindow(nights).filter((n) => {
    const date = normalizeDateParamIso(n.date)!;
    if (seen.has(date)) return false;
    seen.add(date);
    return true;
  });
  const none = (kind: string, noun: [string, string]): KindRow => ({ kind, noun, counted: false, total: 0, hasSource: false, counts: [] });
  return {
    from,
    to,
    rows: [
      tally(oneEach.map(nightLabel), 'Sleep', ['night', 'nights']),
      tally(inWindow(logs).map((log) => (sourceName(log.source) ?? null)), 'Workouts', ['workout', 'workouts']),
      none('Heart rate', ['day', 'days']),
      none('Steps', ['day', 'days']),
      none('Weight', ['day', 'days']),
    ],
  };
}

/** Nothing of a kind the phone can count was recorded in the window. */
export const whoEmpty = (view: WhoView) => view.rows.slice(0, 2).every((row) => row.total === 0);

const from = (label: string) => (label === TYPED ? label : `from ${label}`);

/** "26 nights from Health Connect, 3 typed by you, 1 night from a source that isn’t named"; or why there is no figure. */
export function kindText(row: KindRow): string {
  if (row.counted && row.total === 0) return `none in the last ${WHO_DAYS} days`;
  if (!row.hasSource) return row.total > 0 ? `${plural(row.total, row.noun[0], row.noun[1])}, ${NOT_ON_PHONE}` : NOT_ON_PHONE;
  return row.counts.map((c) => `${plural(c.count, row.noun[0], row.noun[1])} ${from(c.label)}`).join(', ');
}

export const WHO_NOTE = `The last ${WHO_DAYS} days, from the source each record carries on this phone. A kind the phone holds no source for says so. Sources are listed by how many records each recorded, not ranked, and nothing here changes which source the app reads. Nothing in the app reads this.`;
