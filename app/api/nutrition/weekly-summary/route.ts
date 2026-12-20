import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { DEFAULT_TZ, todayInTz, shiftDateStr } from '@trainingai/shared/date-utils'
import { countedNutritionByDay } from '@/lib/health/counted-nutrition'
import { withNoStore } from '@/lib/api/no-store'

async function getHandler() {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const tz = session.user?.timezone ?? DEFAULT_TZ
  const today = todayInTz(tz)
  // Overflow-safe date arithmetic (shiftDateStr), matching the sibling adherence route — never
  // the banned Date.now() − N×86400000 ms-offset pattern (can straddle two local days).
  const from = shiftDateStr(today, -6)
  const repo = await getRepository()

  // RV-218 ④: always seven rows. A day with nothing logged is `logged: false` with zeros: the chart
  // must not average it in or read it as a day he ate nothing. `isToday` is marked here because this
  // is where the user's timezone is known. The counting (#4318: a day's plan-meal estimates count as
  // eaten, as the ring and Body's week-to-date do) is `countedNutritionByDay`, the Coach's read too.
  const counted = await countedNutritionByDay(repo, userId, from, today)
  const days = Array.from({ length: 7 }, (_, i) => shiftDateStr(from, i)).map(date => {
    const day = counted.get(date)
    return day
      ? { ...day, logged: true, isToday: date === today }
      : { date, calories: 0, proteinG: 0, carbsG: 0, fatG: 0, logged: false, isToday: date === today }
  })
  return NextResponse.json(days, { headers: { "Cache-Control": "private, no-store" } })
}

export const GET = withNoStore(getHandler)
