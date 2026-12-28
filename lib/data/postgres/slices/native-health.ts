import { and, asc, eq, gte, inArray, isNull, lt, sql } from 'drizzle-orm';
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';
import { DEFAULT_TZ, shiftDateStr } from '@trainingai/shared/date-utils';
import { projectDeviceHealth } from '@trainingai/shared/health/device-health-projection';
import { HEALTH_IMPORT_MAX_INTERVAL_DAYS } from '@trainingai/shared/health/import-limits';
import { dropObservedHrDayFor, markZoneMinutesStale, settleNights } from './oura';
import { initialSourceMap, mergeSet, type SourceColumn } from '../../health-source';
import { applyDaySteps, withdrawDaySteps } from './day-steps';
import type { getDb } from '../client';
import * as s from '../schema';
import { lockAccountRow } from '@/lib/coach/lock-wait'
import type { OwedImportDay, OweImportDay } from '../../repository'

type Db = ReturnType<typeof getDb>;
export type NativeHealthSource = 'apple_health' | 'health_connect_native';
/** `nextDay`: a reading that may belong to the night ending the following day, which is dated then, so
 *  that day is queued too (#5159). */
type Interval = { start: string; end: string; sleep?: boolean; nextDay?: boolean };
const columns: SourceColumn[] = [
  ['weightKg', 'weight_kg'],
  ['restingHeartRate', 'resting_heart_rate'],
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
  for (const row of intervals) {
    const last = formatInTimeZone(new Date(row.end), timezone, 'yyyy-MM-dd');
    // #5235: a night belongs to its wake day, so a sleep record marks that day alone.
    const first = row.sleep ? last : formatInTimeZone(new Date(row.start), timezone, 'yyyy-MM-dd');
    for (
      let day = first, count = 0;
      day <= last && count < 32;
      day = shiftDateStr(day, 1), count++
    )
      days.add(day);
    if (row.nextDay) days.add(shiftDateStr(last, 1));
  }
  const state = s.nativeHealthProjectionDays;
  // `daily` is left as it is: the rebuild reads what it last projected, and what is still owed.
  if (days.size)
    await db
      .insert(state)
      .values([...days].map((day) => ({ userId, source, day })))
      .onConflictDoUpdate({
        target: [state.userId, state.source, state.day],
        set: { pending: true },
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

export async function setOwedImportDay(db: Db, userId: string, day: string, owed: OwedImportDay | null) {
  if (!owed) return clearOwedImportDay(db, userId, day);
  const state = s.nativeHealthProjectionDays;
  await db
    .update(state)
    .set({ daily: sql`jsonb_set(${state.daily}, '{owed}', ${JSON.stringify(owed)}::jsonb)` })
    .where(and(eq(state.userId, userId), eq(state.day, day), sql`${state.daily} ? 'owed'`));
}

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
    for (const row of days) {
      const current = daily.find((day) => day.date === row.day);
      // #5238: steps follow the day-count rule, not the column ladder.
      if (current?.steps == null && typeof row.daily?.steps === 'number')
        await withdrawDaySteps(tx, userId, row.day, source, row.daily.steps);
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
            steps: null,
            sourceMap: initialSourceMap(columns, day, source),
          })),
        )
        .onConflictDoUpdate({
          target: [body.userId, body.date],
          set: { ...mergeSet('body_metrics', columns, source), updatedAt: new Date() },
        });
    await applyDaySteps(
      tx,
      userId,
      daily.flatMap((day) => (day.steps == null ? [] : [{ date: day.date, steps: day.steps }])),
      source,
      { timezone },
    );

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
