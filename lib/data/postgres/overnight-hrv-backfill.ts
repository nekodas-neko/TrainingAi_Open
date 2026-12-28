/**
 * #3374 — fills `sleep_sessions.overnight_hrv_ms` for past nights from the series already stored, by the
 * rule the sync uses: the main period's row holds the series median, every other row of the date holds
 * nothing. Only that column is written, and no stored score.
 *
 * `fillMissingOvernightHrv` is what every sync runs before it writes anything, so a person's normal
 * moves from the source's averages to our figures in one step rather than a night at a time.
 * `backfillOvernightHrv` is the repair tool (`scripts/backfill-overnight-hrv.cjs`): it looks at every
 * night, so it also corrects a figure left stale while an older server was deployed.
 */
import { sql } from 'drizzle-orm'
import { DEFAULT_TZ } from '@trainingai/shared/date-utils'
import { getDb, getPool } from './client'
import { withUserLock } from './user-lock'
import { getOuraMainSleepPeriods, setOvernightHrv } from './slices/oura'
import { pickMainSleepRows } from './sleep-session-rows'

type Db = ReturnType<typeof getDb>

export interface OvernightHrvFill {
  /** Wake dates looked at. */
  nights: number
  /** Dates whose main row gets a figure it did not have, gets a different one, or only loses one. */
  filled: number
  changed: number
  cleared: number
}

export interface OvernightHrvBackfill extends OvernightHrvFill {
  users: number
  applied: boolean
}

/**
 * Dates whose main night has a usable series and no figure on any of the date's live rows. Once a
 * person is filled this is one read that finds nothing. The main night is picked by the sync's own
 * rule, so a date whose main night has no series (or that holds only a nap) is left out, however
 * good a nap's series is.
 */
async function datesMissingFigure(db: Db, userId: string, tz: string): Promise<string[]> {
  const rows = await db.execute<{
    date: string; sleep_type: string | null; sleep_start: Date; sleep_end: Date; duration_hours: number | null; has_series: boolean
  }>(sql`
    SELECT s.date::text AS date, p.sleep_type, s.sleep_start, s.sleep_end, s.duration_hours,
           COALESCE(jsonb_path_exists(p.hrv, '$.items[*] ? (@.type() == "number" && @ > 0)'), false) AS has_series
      FROM sleep_sessions s
      JOIN oura_cloud_sleep_periods p ON p.user_id = s.user_id AND p.oura_id = s.oura_id
     WHERE s.user_id = ${userId} AND s.deleted_at IS NULL AND NOT s.manual_entry
       AND p.sleep_type IN ('long_sleep', 'sleep')
       AND NOT EXISTS (SELECT 1 FROM sleep_sessions f
                        WHERE f.user_id = s.user_id AND f.date = s.date AND f.deleted_at IS NULL
                          AND f.overnight_hrv_ms IS NOT NULL)`)
  return pickMainSleepRows(rows.rows, tz).filter(r => r.has_series).map(r => r.date)
}

/** Every date that has a cloud period or already holds a figure. */
async function allDates(db: Db, userId: string): Promise<string[]> {
  const rows = await db.execute<{ date: string }>(sql`
    SELECT DISTINCT t.date::text AS date FROM sleep_sessions t
     WHERE t.user_id = ${userId} AND (t.overnight_hrv_ms IS NOT NULL OR EXISTS (
       SELECT 1 FROM oura_cloud_sleep_periods p WHERE p.user_id = t.user_id AND p.oura_id = t.oura_id))`)
  return rows.rows.map(r => r.date)
}

/**
 * One person's dates, under a lock the caller already holds. The writes are one transaction: a fill
 * that fails part way leaves nothing behind.
 */
async function fillDates(db: Db, userId: string, tz: string, dates: string[], apply: boolean): Promise<OvernightHrvFill> {
  const out: OvernightHrvFill = { nights: dates.length, filled: 0, changed: 0, cleared: 0 }
  if (dates.length === 0) return out
  const stored = await db.execute<{ id: string; date: string; ms: number | null }>(sql`
    SELECT s.id, s.date::text AS date, s.overnight_hrv_ms AS ms FROM sleep_sessions s
     WHERE s.user_id = ${userId} AND s.date IN (${sql.join(dates.map(d => sql`${d}::date`), sql`, `)})`)
  const main = new Map((await getOuraMainSleepPeriods(db, userId, dates, tz)).map(m => [m.date, m]))
  const writes: string[] = []
  for (const date of [...dates].sort()) {
    const m = main.get(date) ?? null
    const rows = stored.rows.filter(r => r.date === date)
    const want = (id: string) => (id === m?.sleepSessionId ? m.overnightHrvMs : null)
    if (rows.every(r => r.ms === want(r.id))) continue
    const had = rows.find(r => r.id === m?.sleepSessionId)?.ms ?? null
    if (m?.overnightHrvMs == null) out.cleared++
    else if (had == null) out.filled++
    else out.changed++
    writes.push(date)
  }
  if (apply && writes.length > 0) {
    await db.transaction(async tx => {
      for (const date of writes) await setOvernightHrv(tx as unknown as Db, userId, date, main.get(date) ?? null)
    })
  }
  return out
}

/** The sync's fill. The caller holds the person's `oura-sleep-write` lock. */
export async function fillMissingOvernightHrv(db: Db, userId: string, tz: string): Promise<OvernightHrvFill> {
  return fillDates(db, userId, tz, await datesMissingFigure(db, userId, tz), true)
}

export async function backfillOvernightHrv({ apply }: { apply: boolean }): Promise<OvernightHrvBackfill> {
  const db = getDb()
  const out: OvernightHrvBackfill = { users: 0, nights: 0, filled: 0, changed: 0, cleared: 0, applied: apply }
  const users = await db.execute<{ id: string; timezone: string | null }>(sql`
    SELECT u.id, u.timezone FROM users u
     WHERE EXISTS (SELECT 1 FROM oura_cloud_sleep_periods p WHERE p.user_id = u.id)
        OR EXISTS (SELECT 1 FROM sleep_sessions s WHERE s.user_id = u.id AND s.overnight_hrv_ms IS NOT NULL)`)
  for (const user of users.rows) {
    // The sync's own lock, so a webhook cannot write a night between this read and this write.
    await withUserLock(getPool(), `oura-sleep-write:${user.id}`, async () => {
      const one = await fillDates(db, user.id, user.timezone ?? DEFAULT_TZ, await allDates(db, user.id), apply)
      out.users++
      out.nights += one.nights
      out.filled += one.filled
      out.changed += one.changed
      out.cleared += one.cleared
    }, { label: 'overnight hrv backfill' })
  }
  return out
}
