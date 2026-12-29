/**
 * Settle finished Body Battery days (#3925 item 1).
 *
 * The live route stores today on each read, so a day that has ended holds whatever the app last read,
 * often a morning. Behind the readiness read (where the Activity score is finalised) and behind every
 * route that brings health data in, each finished day of the look-back is recomputed from the whole
 * day with the same step the owner's re-derive job runs, and again when data for it arrives later.
 * `listBodyBatteryDaysToSettle` says which days are due, from `computed_at`.
 */
import type { WorkoutRepository } from '@/lib/data/repository'
import { DEFAULT_TZ, shiftDateStr, todayInTz } from '@trainingai/shared/date-utils'
import { reportServerError } from '@/lib/observability'
import { ACTIVITY_FINALISE_DAYS } from '@/lib/health/activity-finalise'
import { BODY_BATTERY_RESCORE_SIGNED_OFF_FROM } from '@/lib/health/rederive-body-battery'
import { rescoreStoredBodyBatteryDay } from '@/lib/health/body-battery-rescore-day'
import { reportWithheldOnce } from '@/lib/health/withheld-write-report'

/** The Activity score's look-back. */
export const BODY_BATTERY_SETTLE_DAYS = ACTIVITY_FINALISE_DAYS
/** A day is about a dozen queries on a pool of ten; the rest wait for the next read or sync. */
export const BODY_BATTERY_SETTLE_PER_PASS = 3
/** A day that failed is left this long, so it is not retried on every read and cannot hold a slot. */
const RETRY_AFTER_MS = 60 * 60_000

const failedAt = new Map<string, number>()
const reported = new Set<string>()

/** One pass, one day at a time, oldest first. Returns the days it recomputed. */
export async function settleBodyBatteryDays(repo: WorkoutRepository, userId: string, tz: string): Promise<string[]> {
  const today = todayInTz(tz)
  const lookback = shiftDateStr(today, -BODY_BATTERY_SETTLE_DAYS)
  const from = lookback > BODY_BATTERY_RESCORE_SIGNED_OFF_FROM ? lookback : BODY_BATTERY_RESCORE_SIGNED_OFF_FROM
  const due = (await repo.listBodyBatteryDaysToSettle(userId, tz, from, today))
    .filter(d => Date.now() - (failedAt.get(`${userId}:${d}`) ?? -Infinity) >= RETRY_AFTER_MS)
    .slice(0, BODY_BATTERY_SETTLE_PER_PASS)

  for (const date of due) {
    const key = `${userId}:${date}`
    try {
      const [stored] = await repo.getBodyBatteryHistory(userId, date, date)
      if (!stored) continue
      const { action, degraded } = await rescoreStoredBodyBatteryDay({ repo, userId, tz, date, stored, dryRun: false })
      if (action === 'lost-read') {
        failedAt.set(key, Date.now())
        reportWithheldOnce(userId, date, 'body-battery', degraded!)
      } else {
        failedAt.delete(key)
      }
    } catch (err) {
      failedAt.set(key, Date.now())
      if (!reported.has(key)) {
        reported.add(key)
        reportServerError(new Error(`[body-battery-settle] ${date} failed`, { cause: err }), { userId, url: '/api/body-battery#store' })
      }
    }
  }
  return due
}

const running = new Map<string, { again: boolean; done: Promise<void> }>()

/**
 * Fire-and-forget pass for the read and ingest routes: never throws and never delays the response.
 * One pass per person at a time; a call made while one runs has it look once more when it ends, so
 * data that landed during the pass is not left for tomorrow. The timezone is the person's own when
 * not given.
 */
export function settleBodyBatteryDaysSoon(repo: WorkoutRepository, userId: string, tz?: string | null): void {
  const current = running.get(userId)
  if (current) { current.again = true; return }
  const entry = { again: false, done: Promise.resolve() }
  running.set(userId, entry)
  entry.done = (async () => {
    try {
      const zone = tz ?? (await repo.getUserById(userId))?.timezone ?? DEFAULT_TZ
      do {
        entry.again = false
        await settleBodyBatteryDays(repo, userId, zone)
      } while (entry.again)
    } catch (err) {
      reportServerError(new Error('[body-battery-settle] pass failed', { cause: err }), { userId, url: '/api/body-battery#store' })
    } finally {
      running.delete(userId)
    }
  })()
}

/** For tests that must wait for the fire-and-forget pass; nothing in the app calls it. */
export async function whenBodyBatterySettleIdle(userId: string): Promise<void> {
  await running.get(userId)?.done
}

/** Test hook: forget which days failed. */
export function resetBodyBatterySettleFailures(): void {
  failedAt.clear()
  reported.clear()
}
