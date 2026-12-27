// #5238: `body_metrics.steps` is written here and nowhere else in a merge, by `mergeDaySteps`.

import { and, eq } from 'drizzle-orm'
import { DEFAULT_TZ, todayInTz } from '@trainingai/shared/date-utils'
import { mergeDaySteps, STEP_LEDGER_KEYS, withdrawDeviceSteps, type DayStepState, type StepLedger } from '@trainingai/shared/health/day-steps'
import type { getDb } from '../client'
import * as s from '../schema'

type Db = Pick<ReturnType<typeof getDb>, 'select' | 'update'>

async function changeDay(db: Db, userId: string, date: string, change: (stored: DayStepState) => DayStepState) {
  const body = s.bodyMetrics
  const where = and(eq(body.userId, userId), eq(body.date, date))
  // Locked, so two devices writing one day are applied one after the other.
  const [row] = await db.select({ steps: body.steps, sourceMap: body.sourceMap }).from(body).where(where).for('update')
  if (!row) return
  const map = (row.sourceMap ?? {}) as Record<string, string>
  const ledger: StepLedger = Object.fromEntries(STEP_LEDGER_KEYS.flatMap(k => map[k] == null ? [] : [[k, map[k]]]))
  const stored: DayStepState = { steps: row.steps, source: map.steps ?? null, ledger }
  const next = change(stored)
  if (next === stored) return

  const sourceMap: Record<string, string> = { ...map, ...next.ledger }
  for (const key of STEP_LEDGER_KEYS) if (next.ledger[key] == null) delete sourceMap[key]
  if (next.source) sourceMap.steps = next.source
  else delete sourceMap.steps
  if (next.steps === row.steps && JSON.stringify(sourceMap) === JSON.stringify(map)) return
  await db.update(body)
    .set({ steps: next.steps, sourceMap, updatedAt: new Date() })
    .where(where)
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
  // Date order, so two batches sharing days lock them the same way round.
  for (const w of [...writes].sort((a, b) => a.date.localeCompare(b.date))) {
    await changeDay(db, userId, w.date, stored => mergeDaySteps({
      stored, day: w.date, today, ouraCloudFrom: opts.ouraCloudFrom,
      incoming: { steps: w.steps, source, deviceSeen: w.deviceSeen },
    }))
  }
}

/** A device's record was deleted: takes its count back out of the day. */
export async function withdrawDaySteps(db: Db, userId: string, date: string, source: string, steps: number) {
  await changeDay(db, userId, date, stored => withdrawDeviceSteps(stored, source, steps))
}
