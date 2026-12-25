/**
 * #3374 — fills `sleep_sessions.overnight_hrv_ms` for past nights from the series already stored, by the
 * rule the sync uses: the main period's row holds the series median, every other row of the date holds
 * nothing. Only that column is written, and running it again changes nothing, so it also repairs a
 * figure left stale while an older server was deployed. Run by `scripts/backfill-overnight-hrv.cjs`.
 */
import { sql } from 'drizzle-orm'
import { DEFAULT_TZ } from '@trainingai/shared/date-utils'
import { getDb, getPool } from './client'
import { withUserLock } from './user-lock'
import { getOuraMainSleepPeriods, setOvernightHrv } from './slices/oura'

export interface OvernightHrvBackfill {
  users: number
  /** Wake dates looked at. */
  nights: number
  /** Dates whose main row gets a figure it did not have, gets a different one, or only loses one. */
  filled: number
  changed: number
  cleared: number
  applied: boolean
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
      const stored = await db.execute<{ id: string; date: string; ms: number | null }>(sql`
        SELECT s.id, s.date::text AS date, s.overnight_hrv_ms AS ms FROM sleep_sessions s
         WHERE s.user_id = ${user.id} AND s.date IN (
           SELECT t.date FROM sleep_sessions t
            WHERE t.user_id = ${user.id} AND (t.overnight_hrv_ms IS NOT NULL OR EXISTS (
              SELECT 1 FROM oura_cloud_sleep_periods p WHERE p.user_id = t.user_id AND p.oura_id = t.oura_id)))`)
      const dates = [...new Set(stored.rows.map(r => r.date))].sort()
      const main = new Map((await getOuraMainSleepPeriods(db, user.id, dates, user.timezone ?? DEFAULT_TZ)).map(m => [m.date, m]))
      out.users++
      out.nights += dates.length
      for (const date of dates) {
        const m = main.get(date) ?? null
        const rows = stored.rows.filter(r => r.date === date)
        const want = (id: string) => (id === m?.sleepSessionId ? m.overnightHrvMs : null)
        const differ = rows.filter(r => r.ms !== want(r.id))
        if (differ.length === 0) continue
        const had = rows.find(r => r.id === m?.sleepSessionId)?.ms ?? null
        if (m?.overnightHrvMs == null) out.cleared++
        else if (had == null) out.filled++
        else out.changed++
        if (apply) await setOvernightHrv(db, user.id, date, m)
      }
    }, { label: 'overnight hrv backfill' })
  }
  return out
}
