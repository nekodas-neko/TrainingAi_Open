import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { rateLimit } from '@/lib/rate-limit'
import { reportServerError } from '@/lib/observability'
import { invalidUuidResponse } from '@/lib/api/route-errors'
import { nightVitals } from '@/lib/health/readiness-night-inputs'
import { readSwitchDay, SWITCH_DAY_READ } from '@trainingai/shared/health/switch-day-read'
import { lostReads } from '@/lib/degraded-reads'
import { DEFAULT_TZ, todayInTz, shiftDateStr } from '@trainingai/shared/date-utils'
import type { RecoveryDose, RecoveryNight } from '@trainingai/shared/nutrition/weight-response'
import { withNoStore } from '@/lib/api/no-store'

/**
 * Issue 2152 — the two inputs of `recoveryResponse` for ONE supplement: its dose logs (with the
 * time taken) and each night's resting HR and HRV. Raw inputs, not a verdict: the model runs in the
 * card so the reader gets the same numbers from the same function wherever it is shown.
 *
 * Resting HR is the night's LOW (`rhrLowBpm`), HRV the night's average, exactly as the dose/vitals
 * overlay reads them, so the two cards never disagree about what a night was.
 *
 * The window is the longest the overlay allows. The baseline is the nights BEFORE the first dose in
 * the window, so a window that opens after the first dose ever would fold dosed nights into the
 * reference; 180 days covers a course the owner has been on for weeks, not years.
 */
const WINDOW_DAYS = 180

export interface HeartResponseInputs {
  doses: RecoveryDose[]
  nights: RecoveryNight[]
  /** The reads this answer lost (#4548); present only then. */
  degraded?: string[]
}

async function getHandler(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { id } = await ctx.params
  const bad = invalidUuidResponse(id)
  if (bad) return bad
  if (!rateLimit(`heart-response:${userId}`, 30, 60_000)) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }

  const to = todayInTz(session.user?.timezone ?? DEFAULT_TZ)
  const from = shiftDateStr(to, -(WINDOW_DAYS - 1))

  try {
    const repo = await getRepository()
    const [history, summaries, bodyMetrics, switchRead] = await Promise.all([
      repo.listDoseHistory(userId, from, to),
      repo.getOuraDailySummary(userId, from, to),
      repo.listBodyMetrics(userId, from, to),
      // A failed lookup still reads as no switch here, and is named in the answer (#4548).
      readSwitchDay(repo, userId),
    ])
    const reads = lostReads()
    if (!switchRead.ok) reads.lost(SWITCH_DAY_READ)
    const switchDay = switchRead.day
    // `listDoseHistory` is already scoped to this user; filtering by the path id only narrows it.
    const doses: RecoveryDose[] = history.logs
      .filter(l => l.supplementId === id)
      .map(l => ({
        supplementId: l.supplementId, supplementName: l.supplementName, date: l.date,
        amount: l.amount, unit: l.unit, doseText: l.doseText, takenAt: l.takenAt,
      }))
    // The same per-night values and sources as the dose/vitals overlay (`nightVitals`).
    const nights: RecoveryNight[] = nightVitals({ summaries, bodyMetrics, switchDay, from, to }).map(n => ({
      date: n.date, restingHr: n.restingHr, hrvMs: n.hrvMs, restingHrSource: n.restingHrSource, hrvSource: n.hrvSource,
    }))
    const body: HeartResponseInputs = { doses, nights, ...reads.mark() }
    return NextResponse.json(body, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (err) {
    reportServerError(err, { userId, url: req.nextUrl.pathname })
    return NextResponse.json({ error: 'Could not load the heart response' }, { status: 500 })
  }
}

export const GET = withNoStore(getHandler)
