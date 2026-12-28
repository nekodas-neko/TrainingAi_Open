// #5238: `body_metrics.steps` is written here and nowhere else in a merge, by `mergeDaySteps`.

import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { DEFAULT_TZ, todayInTz } from '@trainingai/shared/date-utils'
import { mergeDaySteps, STEP_LEDGER_KEYS, withdrawDeviceSteps, type DayStepState, type StepLedger } from '@trainingai/shared/health/day-steps'
import type { getDb } from '../client'
import * as s from '../schema'

type Db = Pick<ReturnType<typeof getDb>, 'select' | 'execute'>

/** One read locks every day, one statement writes those that changed: the cost does not grow with the days. */
async function changeDays(
  db: Db, userId: string, dates: readonly string[], change: (date: string, stored: DayStepState) => DayStepState,
) {
  if (dates.length === 0) return
  const body = s.bodyMetrics
  // Locked, so two devices writing one day are applied one after the other. In date order, the order
  // `upsertBodyMetrics` inserts in, so two batches sharing days take them the same way round.
  const rows = await db.select({ date: body.date, steps: body.steps, sourceMap: body.sourceMap }).from(body)
    .where(and(eq(body.userId, userId), inArray(body.date, [...dates])))
    .orderBy(asc(body.date))
    .for('update')

  const changed = rows.flatMap(row => {
    const map = (row.sourceMap ?? {}) as Record<string, string>
    const ledger: StepLedger = Object.fromEntries(STEP_LEDGER_KEYS.flatMap(k => map[k] == null ? [] : [[k, map[k]]]))
    const stored: DayStepState = { steps: row.steps, source: map.steps ?? null, ledger }
    const next = change(row.date, stored)
    if (next === stored) return []

    const sourceMap: Record<string, string> = { ...map, ...next.ledger }
    for (const key of STEP_LEDGER_KEYS) if (next.ledger[key] == null) delete sourceMap[key]
    if (next.source) sourceMap.steps = next.source
    else delete sourceMap.steps
    const same = next.steps === row.steps && Object.keys(sourceMap).length === Object.keys(map).length
      && Object.entries(sourceMap).every(([key, value]) => map[key] === value)
    return same ? [] : [sql`(${row.date}::date, ${next.steps}::int, ${JSON.stringify(sourceMap)}::jsonb)`]
  })
  if (changed.length === 0) return
  await db.execute(sql`
    UPDATE ${body} SET steps = v.steps, source_map = v.source_map, updated_at = now()
    FROM (VALUES ${sql.join(changed, sql`, `)}) AS v(date, steps, source_map)
    WHERE ${body.userId} = ${userId} AND ${body.date} = v.date`)
}

/** Merges arriving counts into days whose rows already exist. Run inside the write's transaction. */
export async function applyDaySteps(
  db: Db,
  userId: string,
  writes: readonly { date: string; steps: number; deviceSeen?: number | null }[],
  source: string,
  opts: { timezone?: string | null; ouraCloudFrom?: string | null },
): Promise<void> {
  const today = todayInTz(opts.timezone ?? DEFAULT_TZ)
  const byDate = new Map(writes.map(w => [w.date, w]))
  await changeDays(db, userId, [...byDate.keys()], (day, stored) => {
    const w = byDate.get(day)!
    return mergeDaySteps({
      stored, day, today, ouraCloudFrom: opts.ouraCloudFrom,
      incoming: { steps: w.steps, source, deviceSeen: w.deviceSeen },
    })
  })
}

/** A device's record was deleted: takes its count back out of the day. */
export async function withdrawDaySteps(db: Db, userId: string, date: string, source: string, steps: number) {
  await changeDays(db, userId, [date], (_, stored) => withdrawDeviceSteps(stored, source, steps))
}
