import { and, asc, eq, gte, inArray, isNull, lt, sql } from 'drizzle-orm';
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';
import { DEFAULT_TZ, shiftDateStr, todayInTz } from '@trainingai/shared/date-utils';
import { projectDeviceHealth } from '@trainingai/shared/health/device-health-projection';
import { HEALTH_IMPORT_MAX_INTERVAL_DAYS } from '@trainingai/shared/health/import-limits';
import { dropObservedHrDayFor, markZoneMinutesStale, readinessClearSet, settleNights } from './oura';
import { initialSourceMap, mergeSet, type SourceColumn } from '../../health-source';
import type { getDb } from '../client';
import * as s from '../schema';
import { lockAccountRow } from '@/lib/coach/lock-wait'
import type { OwedImportDay, OweImportDay } from '../../repository'

type Db = ReturnType<typeof getDb>;
export type NativeHealthSource = 'apple_health' | 'health_connect_native';
/** `unscored`: a reading no score takes (#4928), so it alone gives a day nothing to rescore.
 *  `nextDay`: a reading that may belong to the night ending the following day, which is dated then. That
 *  day is queued to keep its scores; the rebuild clears them only if its night value changes (#5159). */
type Interval = { start: string; end: string; sleep?: boolean; unscored?: boolean; nextDay?: boolean };
const columns: SourceColumn[] = [
  ['weightKg', 'weight_kg'],
  ['restingHeartRate', 'resting_heart_rate'],
  ['steps', 'steps'],
  ['activeCalories', 'active_calories'],
  ['hrvMs', 'hrv_ms'],
  ['spo2Pct', 'spo2_pct'],
].map(([prop, col]) => ({ prop, col }));
const sleepColumns: SourceColumn[] = [
  ['durationHours', 'duration_hours'],
  ['deepSleepHours', 'deep_sleep_hours'],
  ['remSleepHours', 'rem_sleep_hours'],
  ['lightSleepHours', 'light_sleep_hours'],
  ['awakHours', 'awake_hours'],
  ['sleepPhase5Min', 'sleep_phase_5_min'],
].map(([prop, col]) => ({ prop, col }));
// #4928: written only on a night this import holds. Filled into another source's night that starts at
// the same instant, deleting the record would leave it there.
const breathingColumn: SourceColumn = { prop: 'respiratoryRate', col: 'respiratory_rate' };
export const projectionLock = (userId: string, source: NativeHealthSource) =>
  sql`SELECT pg_advisory_xact_lock(hashtextextended(${`native-health:${source}:${userId}`},0))`;
export function healthProjectionStart(from: Date, timezone: string) {
  return fromZonedTime(`${shiftDateStr(formatInTimeZone(from, timezone, 'yyyy-MM-dd'), -HEALTH_IMPORT_MAX_INTERVAL_DAYS)}T00:00:00`, timezone);
}

export async function queueHealthDays(
  db: Db,
  userId: string,
  source: NativeHealthSource,
  intervals: Interval[],
  timezone = DEFAULT_TZ,
) {
  const days = new Set<string>();
  const scored = new Set<string>();
  for (const row of intervals) {
    const add = (day: string) => {
      days.add(day);
      if (!row.unscored) scored.add(day);
    };
    const last = formatInTimeZone(new Date(row.end), timezone, 'yyyy-MM-dd');
    // #5235: a night belongs to its wake day, so a sleep record marks that day alone.
    const first = row.sleep ? last : formatInTimeZone(new Date(row.start), timezone, 'yyyy-MM-dd');
    for (
      let day = first, count = 0;
      day <= last && count < 32;
      day = shiftDateStr(day, 1), count++
    )
      add(day);
    if (row.nextDay) days.add(shiftDateStr(last, 1));
  }
  const state = s.nativeHealthProjectionDays;
  // `daily` carries the mark until the day is rebuilt. A day already waiting on a scored change keeps
  // none, whichever of the two arrived first.
  const keepScores = { unscoredOnly: 1 };
  const conflictTarget = [state.userId, state.source, state.day];
  const unscoredDays = [...days].filter((day) => !scored.has(day));
  if (unscoredDays.length)
    await db
      .insert(state)
      .values(unscoredDays.map((day) => ({ userId, source, day, daily: keepScores })))
      .onConflictDoUpdate({
        target: conflictTarget,
        set: {
          pending: true,
          daily: sql`CASE WHEN ${state.pending} AND NOT COALESCE(${state.daily} ? 'unscoredOnly', false) THEN ${state.daily}
            ELSE COALESCE(${state.daily}, '{}'::jsonb) || excluded.daily END`,
        },
      });
  if (scored.size)
    await db
      .insert(state)
      .values([...scored].map((day) => ({ userId, source, day })))
      .onConflictDoUpdate({
        target: conflictTarget,
        set: { pending: true, daily: sql`${state.daily} - 'unscoredOnly'` },
      });
}

export async function listOwedImportDays(db: Db, userId: string) {
  const state = s.nativeHealthProjectionDays;
  const rows = await db
    .select({ day: state.day, daily: state.daily })
    .from(state)
    .where(and(eq(state.userId, userId), sql`${state.daily} ? 'owed'`));
  return rows.map((row) => ({ day: row.day, owed: row.daily!.owed as OwedImportDay }));
}

export async function clearOwedImportDay(db: Db, userId: string, day: string) {
  const state = s.nativeHealthProjectionDays;
  await db
    .update(state)
    .set({ daily: sql`NULLIF(${state.daily} - 'owed', '{}'::jsonb)` })
    .where(and(eq(state.userId, userId), eq(state.day, day), sql`${state.daily} ? 'owed'`));
}

export async function setOwedImportDay(db: Db, userId: string, day: string, owed: OwedImportDay) {
  const state = s.nativeHealthProjectionDays;
  await db
    .update(state)
    .set({ daily: sql`jsonb_set(${state.daily}, '{owed}', ${JSON.stringify(owed)}::jsonb)` })
    .where(and(eq(state.userId, userId), eq(state.day, day), sql`${state.daily} ? 'owed'`));
}

/** The readings come back in no fixed order, so the same mean can differ in its last digit. */
const nightValueChanged = (before: number | null | undefined, after: number | null | undefined) =>
  before == null || after == null ? (before ?? null) !== (after ?? null) : Math.abs(after - before) > 1e-6;

export async function rebuildNativeHealth(
  db: Db,
  userId: string,
  source: NativeHealthSource,
  timezone: string,
  project: (db: Db, from: Date, to: Date) => Promise<ReturnType<typeof projectDeviceHealth>>,
  owe?: OweImportDay,
) {
  // #3774: the heart-rate rows this rebuild deletes or writes, reported once it has committed so the
  // kept part of the observed profile is dropped for a change to an earlier day.
  const heartChanged: Date[] = [];
  const done = await db.transaction(async (tx) => {
    await tx.execute(projectionLock(userId, source));
    await lockAccountRow(tx as never, userId); // #5124
    const state = s.nativeHealthProjectionDays;
    const pending = await tx
      .select()
      .from(state)
      .where(and(eq(state.userId, userId), eq(state.source, source), eq(state.pending, true)))
      .orderBy(asc(state.day))
      .limit(7);
    const days = pending.filter((row) => row.day <= shiftDateStr(pending[0].day, 6));
    const keys = days.map((row) => row.day);
    const from = days.length
      ? fromZonedTime(`${shiftDateStr(keys[0], -1)}T00:00:00`, timezone)
      : new Date();
    const to = days.length
      ? fromZonedTime(`${shiftDateStr(keys.at(-1)!, 2)}T00:00:00`, timezone)
      : from;
    const result = days.length
      ? await project(tx as unknown as Db, from, to)
      : {
          daily: [],
          sleep: [],
          heart: [],
          hrv: null,
        };
    const daily = result.daily.filter((day) => keys.includes(day.date));
    const heart = result.heart.filter((point) =>
      keys.includes(formatInTimeZone(point.timestamp, timezone, 'yyyy-MM-dd')),
    );
    const body = s.bodyMetrics;
    // #5159: night HRV is scored, and a day queued to keep its scores may still gain or lose it.
    const keeping = days.filter((row) => row.daily?.unscoredOnly).map((row) => row.day);
    const nightHrv = async () => new Map(!keeping.length ? [] : (await tx
      .select({ day: body.date, value: body.hrvMs })
      .from(body)
      .where(and(eq(body.userId, userId), inArray(body.date, keeping))))
      .map((row) => [row.day, row.value]));
    const hrvBefore = await nightHrv();
    for (const row of days) {
      const current = daily.find((day) => day.date === row.day);
      for (const { prop, col } of columns) {
        if (
          current?.[prop as keyof typeof current] != null ||
          typeof row.daily?.[prop] !== 'number'
        )
          continue;
        await tx
          .update(body)
          .set({
            [prop]: null,
            sourceMap: sql`COALESCE(${body.sourceMap},'{}'::jsonb)-${col}`,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(body.userId, userId),
              eq(body.date, row.day),
              sql`${body.sourceMap}->>${col}=${source} AND ${sql.raw(col)}=${row.daily![prop]}`,
            ),
          );
      }
    }
    if (daily.length)
      await tx
        .insert(body)
        .values(
          daily.map((day) => ({
            userId,
            ...day,
            sourceMap: initialSourceMap(columns, day, source),
          })),
        )
        .onConflictDoUpdate({
          target: [body.userId, body.date],
          set: { ...mergeSet('body_metrics', columns, source), updatedAt: new Date() },
        });

    const t = s.sleepSessions;
    const prefix = source === 'apple_health' ? 'apple-health:' : 'health-connect-native:';
    // #3115: each night follows the night ladder before it is written. One a higher-ranked night
    // already holds (Oura Cloud, the ring, the legacy Health Connect writer) is not written, and its
    // own earlier row is tombstoned below with the other nights no longer projected.
    const { kept } = await settleNights(
      tx as unknown as Db,
      userId,
      result.sleep
        .filter((night) => keys.includes(night.date))
        .map((night) => ({
          night,
          sleepStart: new Date(night.sleepStart),
          sleepEnd: new Date(night.sleepEnd),
          durationHours: night.durationHours,
        })),
      source,
      { ownPrefix: prefix },
    );
    const sleep = kept.map(({ night }) => night);
    const starts = sleep.map((night) => new Date(night.sleepStart));
    if (keys.length)
      await tx
        .update(t)
        .set({ deletedAt: new Date(), updatedAt: new Date() })
        .where(
          and(
            eq(t.userId, userId),
            inArray(t.date, keys),
            eq(t.manualEntry, false),
            sql`${t.ouraId} LIKE ${prefix + '%'}`,
            sql`${t.sourceMap}->>'duration_hours'=${source}`,
            isNull(t.deletedAt),
            starts.length
              ? sql`${t.sleepStart} NOT IN (${sql.join(
                  starts.map((start) => sql`${start}`),
                  sql`,`,
                )})`
              : undefined,
          ),
        );
    if (sleep.length) {
      const merged = mergeSet('sleep_sessions', sleepColumns, source);
      const owns = sql`${t.deletedAt} IS NOT NULL OR (${merged.sourceMap})->>'duration_hours'=${source}`;
      await tx
        .insert(t)
        .values(
          sleep.map((night) => ({
            userId,
            date: night.date,
            ouraId: prefix + night.sleepStart,
            sleepStart: new Date(night.sleepStart),
            sleepEnd: new Date(night.sleepEnd),
            durationHours: night.durationHours,
            deepSleepHours: night.deepSleepHours,
            remSleepHours: night.remSleepHours,
            lightSleepHours: night.lightSleepHours,
            awakHours: night.awakHours,
            sleepPhase5Min: night.sleepPhase5Min,
            respiratoryRate: night.respiratoryRate,
            sourceMap: initialSourceMap([...sleepColumns, breathingColumn], night, source),
            manualEntry: false,
          })),
        )
        .onConflictDoUpdate({
          target: [t.userId, t.sleepStart],
          set: {
            ...Object.fromEntries(
              sleepColumns.map(({ prop, col }) => [
                prop,
                sql`CASE WHEN ${owns} THEN ${sql.raw(`excluded.${col}`)} ELSE ${merged[prop]} END`,
              ]),
            ),
            respiratoryRate: sql`CASE WHEN ${owns} THEN excluded.respiratory_rate ELSE ${t.respiratoryRate} END`,
            sourceMap: sql`CASE WHEN ${owns} THEN excluded.source_map ELSE ${merged.sourceMap} END`,
            sleepEnd: sql`CASE WHEN ${owns} THEN excluded.sleep_end ELSE ${t.sleepEnd} END`,
            ouraId: sql`CASE WHEN ${owns} THEN excluded.oura_id ELSE ${t.ouraId} END`,
            deletedAt: null,
            updatedAt: new Date(),
          },
          setWhere: eq(t.manualEntry, false),
        });
    }
    const hr = s.ouraHeartrate;
    const byTimestamp = new Map(heart.map((point) => [point.timestamp.getTime(), point.bpm]));
    const stored = new Map<number, number>();
    if (keys.length) {
      const previous = await tx
        .select()
        .from(hr)
        .where(
          and(
            eq(hr.userId, userId),
            eq(hr.source, source),
            gte(hr.timestamp, from),
            lt(hr.timestamp, to),
          ),
        );
      const obsolete = previous.filter(
        (point) =>
          keys.includes(formatInTimeZone(point.timestamp, timezone, 'yyyy-MM-dd')) &&
          !byTimestamp.has(point.timestamp.getTime()),
      );
      for (const point of previous) stored.set(point.timestamp.getTime(), point.bpm);
      for (const point of obsolete) heartChanged.push(point.timestamp);
      for (let i = 0; i < obsolete.length; i += 500)
        await tx.delete(hr).where(
          and(
            eq(hr.userId, userId),
            eq(hr.source, source),
            inArray(
              hr.timestamp,
              obsolete.slice(i, i + 500).map((point) => point.timestamp),
            ),
          ),
        );
    }
    // A point already stored with the same bpm changes nothing a reader sees.
    for (const point of heart)
      if (stored.get(point.timestamp.getTime()) !== point.bpm) heartChanged.push(point.timestamp);
    for (let i = 0; i < heart.length; i += 500)
      await tx
        .insert(hr)
        .values(heart.slice(i, i + 500).map((point) => ({ userId, ...point, source })))
        .onConflictDoUpdate({
          target: [hr.userId, hr.timestamp],
          set: { bpm: sql`excluded.bpm`, source, updatedAt: new Date() },
          setWhere: sql`${hr.source}=${source}`,
        });

    if (keys.length) {
      // #3862: the shared stale marker, so a read racing this write can't cache the old split back,
      // and the retention day is the zone cache's own (the partly pruned cutoff day is frozen).
      await markZoneMinutesStale(tx, userId, keys, timezone);
      // #4928: a day queued to keep its scores does, unless its night HRV is now different (#5159).
      const hrvAfter = await nightHrv();
      const rescore = days
        .filter((row) => !row.daily?.unscoredOnly || nightValueChanged(hrvBefore.get(row.day), hrvAfter.get(row.day)))
        .map((row) => row.day);
      // #5235: today only, which the next read rewrites. A finished day's scores are not cleared
      // here: `withImportRescore` scores it again when one of its inputs changed.
      const recoverable = rescore.filter((day) => day >= todayInTz(timezone));
      if (recoverable.length) {
        await tx
          .update(s.ouraDailyDerived)
          // #3163 review: the illness radar's fields are stored beside readiness from the same inputs
          // (#3086), so a day cleared for recompute must not keep a flag the next read would not set.
          // #3872 review: nor the score's source, ACWR or model stamp: the Oura re-score's own clear.
          .set({ ...readinessClearSet(), sleepScore: null, activityScore: null })
          .where(
            and(
              eq(s.ouraDailyDerived.userId, userId),
              inArray(s.ouraDailyDerived.day, recoverable),
              eq(s.ouraDailyDerived.readinessSource, 'generic-derived'),
              // #2992: only a day this import fed. Since #2984 each contributor names its device, so
              // an Oura Cloud day (also `generic-derived` once no ring row is in the window) keeps
              // its scores; nulling it would leave the day empty, because the readiness read only
              // rewrites the current night. A row with no contributor sources predates that and is
              // cleared as before.
              sql`(${s.ouraDailyDerived.readinessContributors} IS NULL
                OR NOT jsonb_path_exists(${s.ouraDailyDerived.readinessContributors}, '$.*.source')
                OR (jsonb_path_exists(${s.ouraDailyDerived.readinessContributors}, '$.* ? (@.source == $src)', jsonb_build_object('src', ${source}::text))
                  -- #3077: a day any Oura input fed is never cleared, whatever its label.
                  AND NOT jsonb_path_exists(${s.ouraDailyDerived.readinessContributors}, '$.* ? (@.source == "oura_cloud" || @.source == "oura_ble")')))`,
            ),
          );
      }
      // #5235: kept in this transaction, so a day whose scoring is lost is still known. The first
      // value stored wins: it is what the day's scores were made from.
      const heartDays = new Set(heartChanged.map((at) => formatInTimeZone(at, timezone, 'yyyy-MM-dd')));
      const stateDaily = (row: (typeof days)[number]) => {
        const projected = daily.find((day) => day.date === row.day) ?? null;
        const owed = owe?.(row.day, heartDays.has(row.day), row.daily?.owed as OwedImportDay | undefined);
        return owed ? { ...projected, owed } : projected;
      };
      await tx
        .insert(state)
        .values(
          days.map((row) => ({
            userId,
            source,
            day: row.day,
            pending: false,
            daily: stateDaily(row),
          })),
        )
        .onConflictDoUpdate({
          target: [state.userId, state.source, state.day],
          set: { pending: false, daily: sql`excluded.daily` },
        });
    }
    const more = await tx
      .select({ day: state.day })
      .from(state)
      .where(and(eq(state.userId, userId), eq(state.source, source), eq(state.pending, true)))
      .limit(1);
    return {
      measurements: daily.length + sleep.length + heart.length,
      nights: sleep.length,
      days: daily.length,
      heartRate: heart.length,
      hrv: result.hrv,
      pending: more.length > 0,
      completedAt: new Date().toISOString(),
    };
  });
  dropObservedHrDayFor(userId, heartChanged);
  return done;
}
