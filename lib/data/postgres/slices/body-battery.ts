import { eq, and, gte, lte, lt, asc, sql } from 'drizzle-orm'
import type { getDb } from '../client'
import * as s from '../schema'
import type { BodyBatteryDailyRow } from '../../repository'

type Db = ReturnType<typeof getDb>

// Write-through daily snapshot. The route calls this every time it computes, so
// the last call of the day lands as that day's end-of-day record. Keyed on
// (user_id, date) — repeated calls update the same row.
//
// TN-20 — and "the last call wins" is exactly what lost four days. A read whose waking-hours HR
// query comes back empty computes a whole day of nothing (`hrSampleCount` 0, charged 0, drained 0,
// `endValue` back at the anchor) and, before the guard below, wrote that straight over a correct
// row. Measured in production 2026-09-21: 4 of 84 days store `hr_sample_count = 0` against 272,
// 265, 1,954 and 3,767 raw samples, all four with `total_charged = total_drained = 0` and
// `end_value = anchor`. The owner's own screenshot had shown "−113 drained" on one of them hours
// before the row was flattened.
//
// **The entry guessed a recompute with a delete-before-guard (the Q-528 shape). There is no
// recompute and no delete** — this is the only writer of the table, and it is the ordinary read
// path. That is why nothing looked suspicious: the destructive write is a `GET`.
//
// The guard is deliberately "is the incoming row EMPTY?", not "does it have at least as many
// samples as the stored one?". A monotonic rule would also block a legitimate downward correction
// and could freeze a day at a bad value; the failure being fixed is zero-against-thousands, which
// the entry distinguishes from the ordinary case where a stored count sits slightly *below* raw
// because of waking-hours windowing.
//
// It also repairs rather than only protecting: a later read of the same day that DOES see samples
// passes the guard and overwrites the empty row, so a day flattened in the morning heals itself by
// evening. That is this entry's pass test, met by the write path instead of by a backfill.
//
// Returns whether the row was written. `false` means the guard kept the stored day. The re-derive
// reports that rather than counting the day as moved (#2230).
//
// #3925: `computed_at` is when the row's inputs were read (`asOf`), not when it was inserted. A write
// worked out from older inputs than the stored row's is refused: a live read of "today" that lands
// after midnight must not put its part-day value back over the settled day.
export async function upsertBodyBatteryDaily(db: Db, userId: string, row: BodyBatteryDailyRow, asOf: Date = new Date()): Promise<boolean> {
  const written = await db.insert(s.bodyBatteryDaily)
    .values({
      userId,
      date:          row.date,
      anchor:        row.anchor,
      anchorSource:  row.anchorSource,
      endValue:      row.endValue,
      dayMin:        row.dayMin,
      dayMax:        row.dayMax,
      totalCharged:  row.totalCharged,
      totalDrained:  row.totalDrained,
      restingHr:     row.restingHr,
      hrMax:         row.hrMax,
      hrMaxObserved: row.hrMaxObserved ?? null,
      hrSampleCount: row.hrSampleCount,
      modelVersion:  row.modelVersion,
      computedAt:    asOf,
    })
    .onConflictDoUpdate({
      target: [s.bodyBatteryDaily.userId, s.bodyBatteryDaily.date],
      set: {
        anchor:        row.anchor,
        anchorSource:  row.anchorSource,
        endValue:      row.endValue,
        dayMin:        row.dayMin,
        dayMax:        row.dayMax,
        totalCharged:  row.totalCharged,
        totalDrained:  row.totalDrained,
        restingHr:     row.restingHr,
        hrMax:         row.hrMax,
        hrMaxObserved: row.hrMaxObserved ?? null,
        hrSampleCount: row.hrSampleCount,
        modelVersion:  row.modelVersion,
        computedAt:    asOf,
        updatedAt:     sql`now()`,
      },
      // Never overwrite a day that RECORDED MOVEMENT with one that recorded none. A row that
      // measured nothing is still insertable (a genuinely sample-less day) and still replaceable by
      // another such row — what cannot happen is measured → unmeasured.
      //
      // ⚠ RV-163 widened this from `hr_sample_count > 0`, which counted a day as measured on a
      // single sample. 2026-09-23 stored **2** samples against the ring's 203, with 0 charged, 0
      // drained and `end_value` sitting on the anchor — the flattened shape exactly, passing a
      // guard written to stop it. That was TN-20's unidentified trigger.
      //
      // It is deliberately still a SHAPE test rather than a threshold. TN-20 ruled out a monotonic
      // `excluded >= stored` because it freezes a day at a bad value and blocks a legitimate
      // downward correction, and that reasoning holds; a "fewer than N samples" floor would just be
      // the same rule with an invented constant. All four days TN-20 measured, and this one, share
      // charged = 0 AND drained = 0 — a day that genuinely moved never looks like that, whatever
      // its sample count. So no constant is chosen here, and a corrected day with real movement
      // still writes.
      //
      // It still repairs: a later read that does see movement passes and overwrites the flat row.
      setWhere: sql`
        excluded.computed_at >= ${s.bodyBatteryDaily.computedAt} AND (
          (excluded.hr_sample_count > 0 AND (excluded.total_charged > 0 OR excluded.total_drained > 0))
          OR ${s.bodyBatteryDaily.hrSampleCount} = 0
          OR (${s.bodyBatteryDaily.totalCharged} = 0 AND ${s.bodyBatteryDaily.totalDrained} = 0)
        )
      `,
    })
    .returning({ date: s.bodyBatteryDaily.date })
  return written.length > 0
}

/**
 * #3925: records that the stored day is what its inputs gave at `asOf`, leaving every value and
 * `updated_at` as they are.
 */
export async function markBodyBatterySettled(db: Db, userId: string, date: string, asOf: Date): Promise<void> {
  await db.update(s.bodyBatteryDaily)
    .set({ computedAt: asOf })
    .where(and(eq(s.bodyBatteryDaily.userId, userId), eq(s.bodyBatteryDaily.date, date), lt(s.bodyBatteryDaily.computedAt, asOf)))
}

/** An input stamped this long before a row's `computed_at` can still have been unread then: its
 *  `updated_at` is its transaction's start, and it shows only once that transaction commits. */
const INPUT_COMMIT_MARGIN_MINUTES = 2

/**
 * #3925: the days in `[from, before)` that are due, in the order to take them.
 *
 * First those never settled (last worked out before the local day ended), newest first. #5358: that
 * includes a day with no row at all, because nobody opened a screen that stores one, when it has heart
 * rate and something to start from (that day's readiness, or a sleep). Then settled
 * days, least recently worked out first: last worked out before `recheckBefore`, with heart rate, a
 * workout (a deletion included), a sleep, the day's body metrics, a logged activity or the source's
 * daily row written since. The order and `recheckBefore` matter because a routine health sync
 * re-stamps rows it did not change, which makes every day it covers look newer each time.
 */
export async function listBodyBatteryDaysToSettle(
  db: Db, userId: string, tz: string, from: string, before: string, recheckBefore: Date,
): Promise<string[]> {
  const res = await db.execute<{ date: string }>(sql`
    SELECT d.date::text AS date
    FROM (
      SELECT ${userId}::uuid AS user_id, g.day::date AS date, b.id IS NULL AS missing,
             COALESCE(b.computed_at, '-infinity'::timestamptz) AS computed_at
      FROM generate_series(${from}::date::timestamp, ${before}::date::timestamp - interval '1 day', interval '1 day') g(day)
      LEFT JOIN body_battery_daily b ON b.user_id = ${userId}::uuid AND b.date = g.day::date
    ) d
    CROSS JOIN LATERAL (
      SELECT d.date::timestamp AT TIME ZONE ${tz}::text AS day_start,
             (d.date + 1)::timestamp AT TIME ZONE ${tz}::text AS day_end
    ) w
    CROSS JOIN LATERAL (
      SELECT GREATEST(
        (SELECT max(h.updated_at) FROM oura_heartrate h
          WHERE h.user_id = d.user_id AND h.timestamp >= w.day_start AND h.timestamp < w.day_end),
        (SELECT max(GREATEST(ws.updated_at, el.updated_at, sl.updated_at)) FROM workout_sessions ws
          LEFT JOIN exercise_logs el ON el.workout_session_id = ws.id
          LEFT JOIN set_logs sl ON sl.exercise_log_id = el.id
          WHERE ws.user_id = d.user_id AND ws.started_at >= w.day_start AND ws.started_at < w.day_end),
        (SELECT max(ss.updated_at) FROM sleep_sessions ss WHERE ss.user_id = d.user_id AND ss.date = d.date),
        (SELECT max(bm.updated_at) FROM body_metrics bm WHERE bm.user_id = d.user_id AND bm.date = d.date),
        (SELECT max(al.updated_at) FROM activity_logs al WHERE al.user_id = d.user_id AND al.date = d.date),
        (SELECT max(od.synced_at) FROM oura_daily od WHERE od.user_id = d.user_id AND od.date = d.date)
      ) AS newest
    ) i
    WHERE (NOT d.missing OR (
        EXISTS (SELECT 1 FROM oura_heartrate h
          WHERE h.user_id = d.user_id AND h.timestamp >= w.day_start AND h.timestamp < w.day_end)
        AND (EXISTS (SELECT 1 FROM oura_daily_derived r
              WHERE r.user_id = d.user_id AND r.day = d.date AND r.readiness_score IS NOT NULL)
          OR EXISTS (SELECT 1 FROM sleep_sessions ss
              WHERE ss.user_id = d.user_id AND ss.date = d.date AND ss.deleted_at IS NULL))))
      AND (d.computed_at < w.day_end
        OR (d.computed_at < ${recheckBefore.toISOString()}::timestamptz
          AND i.newest > d.computed_at - make_interval(mins => ${INPUT_COMMIT_MARGIN_MINUTES})))
    ORDER BY (d.computed_at < w.day_end) DESC,
      CASE WHEN d.computed_at < w.day_end THEN d.date END DESC,
      d.computed_at, d.date DESC
  `)
  return res.rows.map(r => r.date)
}

/**
 * The guard's "this day recorded movement" test, in TypeScript, so a dry run can say which days
 * the write would keep. The SQL `setWhere` above is the rule; this restates it as
 * `measured(incoming) || !measured(stored)`. `tn20-empty-snapshot-guard.test.ts` runs both over the
 * same rows, so the two cannot drift apart silently.
 */
/**
 * #3079. A readiness anchor is frozen for the rest of its day (`resolveAnchor`), so when the night
 * that readiness was scored from changes, the day's curve would stay walked from the old score. This
 * marks the stored anchor provisional again (`default`), so the next read re-chooses it: readiness
 * once it is recomputed, the night's own sleep score until then. Only a `readiness` anchor is
 * touched; a provisional one is re-chosen on every read already. Returns whether a row changed.
 */
export async function releaseBodyBatteryAnchor(db: Db, userId: string, date: string): Promise<boolean> {
  const rows = await db.update(s.bodyBatteryDaily)
    .set({ anchorSource: 'default', updatedAt: new Date() })
    .where(and(eq(s.bodyBatteryDaily.userId, userId), eq(s.bodyBatteryDaily.date, date), eq(s.bodyBatteryDaily.anchorSource, 'readiness')))
    .returning({ id: s.bodyBatteryDaily.id })
  return rows.length > 0
}

export function isMeasuredBatteryDay(row: Pick<BodyBatteryDailyRow, 'hrSampleCount' | 'totalCharged' | 'totalDrained'>): boolean {
  return row.hrSampleCount > 0 && (row.totalCharged > 0 || row.totalDrained > 0)
}

export async function getBodyBatteryHistory(
  db: Db, userId: string, startDate: string, endDate: string,
): Promise<BodyBatteryDailyRow[]> {
  const rows = await db
    .select()
    .from(s.bodyBatteryDaily)
    .where(and(
      eq(s.bodyBatteryDaily.userId, userId),
      gte(s.bodyBatteryDaily.date, startDate),
      lte(s.bodyBatteryDaily.date, endDate),
    ))
    .orderBy(asc(s.bodyBatteryDaily.date))
  return rows.map(r => ({
    date:          r.date,
    anchor:        r.anchor,
    anchorSource:  r.anchorSource,
    endValue:      r.endValue,
    dayMin:        r.dayMin,
    dayMax:        r.dayMax,
    totalCharged:  r.totalCharged,
    totalDrained:  r.totalDrained,
    restingHr:     r.restingHr,
    hrMax:         r.hrMax,
    hrMaxObserved: r.hrMaxObserved,
    hrSampleCount: r.hrSampleCount,
    modelVersion:  r.modelVersion,
  }))
}
