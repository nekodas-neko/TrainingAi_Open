/**
 * The health-source precedence ladder, in one place and free of any database driver.
 *
 * `manual > scale_ble > oura_ble > oura_cloud > health_connect/apple_health > unknown(legacy)`. A direct scale
 * reading is a real device measurement, so it outranks the ring; the user's own entry still
 * outranks the scale. `oura_cloud` keeps its rung even though nothing writes at it any more —
 * every pre-re-key row's stored `source_map` still names it, and a live BLE write has to out-rank
 * those rows rather than tie them.
 *
 * One exception, by day: from the day a user switched to the Oura API, `oura_cloud` beats a leftover
 * `oura_ble` value and a ring write cannot take the field back (`mergeSet`'s `ouraCloudFrom`, #2985).
 *
 * It lives here rather than in `lib/data/health-source.ts` because the rank is also read by the
 * Oura rollup, which is runtime-agnostic (`lib/oura-ble/rollup/run.ts`) — importing it from the
 * `lib/data` module dragged `drizzle-orm` into a graph that must be able to run in a WebView.
 * `mergeSet` and the rest of the SQL-building half stay there and import this.
 */

export const HEALTH_SOURCES = [
  'health_connect',
  'health_connect_native',
  'apple_health',
  'oura_cloud',
  'oura_ble',
  'scale_ble',
  'manual',
] as const;
export type HealthSource = (typeof HEALTH_SOURCES)[number];

/**
 * #2998: whether `day` falls before the day the user switched sources, so the earlier source's own
 * value still stands for it. With no switch, every day is before it. Today the one switch is from the
 * ring over BLE to the Oura API (`getOuraCloudSwitchDay`): from that day the ring's rows are partial
 * leftovers and the API's whole-day value is read instead. The one test for it: the night ladder
 * (`storedNight`) and every reader that falls back between the two go through it. (Named
 * `ringValueStands` before #3597.)
 */
export function beforeSourceSwitch(day: string, switchDay: string | null | undefined): boolean {
  return switchDay == null || day < switchDay;
}

/** Ascending precedence. Anything absent here — including `null` on a legacy row — ranks 0. */
export const SOURCE_RANK: Record<HealthSource, number> = {
  health_connect: 1,
  health_connect_native: 0.5,
  apple_health: 1,
  oura_cloud: 2,
  oura_ble: 3,
  scale_ble: 4,
  manual: 5,
};

/** Precedence rank; null/unknown (legacy rows written before provenance existed) rank 0. */
export function sourceRank(source: string | null | undefined): number {
  return source && source in SOURCE_RANK ? SOURCE_RANK[source as HealthSource] : 0;
}

/**
 * The aggregator tier: the sources at the bottom of the ladder, which pass on what some other app or
 * device wrote (Health Connect, Apple Health). Derived from `SOURCE_RANK`, so every rule about the
 * tier agrees on who is in it.
 */
export const AGGREGATOR_SOURCES: readonly string[] = HEALTH_SOURCES
  .filter(s => SOURCE_RANK[s] <= SOURCE_RANK.health_connect);

/** False for null: a row from before provenance was written by a device, not by an aggregator. */
export function isAggregatorSource(source: string | null | undefined): boolean {
  return source != null && AGGREGATOR_SOURCES.includes(source);
}

/**
 * #4928: blood oxygen and breathing rate from the aggregator tier are stored and shown, and no score,
 * rest check or plan reads them. Every scoring read of those two goes through here, before anything
 * picks which device is in use. Letting them count is a tuning change of its own.
 */
export function scoredOxygenOrBreathing(
  value: number | null | undefined,
  source: string | null | undefined,
): number | null {
  return isAggregatorSource(source) ? null : value ?? null;
}

/** A body-metrics row holding nothing but blood oxygen that no score reads: to a score, no row. */
export function holdsOnlyUnscoredOxygen(row: object): boolean {
  const { spo2Pct, spo2Source } = row as { spo2Pct?: unknown; spo2Source?: string };
  return spo2Pct != null && isAggregatorSource(spo2Source)
    && Object.entries(row).every(([key, value]) => value == null || NOT_A_MEASUREMENT.test(key));
}
/** A row's identity, its blood oxygen (judged above) and its provenance. */
const NOT_A_MEASUREMENT = /^(id|userId|date|createdAt|spo2Pct)$|(Source|Method)$/;

/**
 * #3080: the ladder for a whole NIGHT rather than one field. Every device keeps its field rank, but a
 * night the user typed in ranks below every device: a device night always wins over a typed one
 * (#2338), even though a typed value outranks a device value field by field.
 */
export function nightSourceRank(source: string | null | undefined, manualEntry: boolean): number {
  return manualEntry ? -1 : sourceRank(source);
}
