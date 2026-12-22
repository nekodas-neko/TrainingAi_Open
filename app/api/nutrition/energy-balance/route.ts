import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { DEFAULT_TZ, todayInTz, normalizeDateParamIso } from '@trainingai/shared/date-utils'
import { computeEnergyBalance, type EnergyBalanceResult } from '@/lib/health/energy-balance-service'
import { withNoStore } from '@/lib/api/no-store'

/**
 * `degraded` names the reads that failed for this answer (#4497). It is present only then, so an answer
 * with nothing missing is byte-for-byte what it always was. The figures are unchanged either way: a failed
 * read still costs only its own part. The phone keeps its last good copy of the day when it sees the mark.
 */
export type EnergyBalanceResponse = EnergyBalanceResult & { degraded?: string[] }

async function getHandler(req: NextRequest) {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const tz = session.user?.timezone ?? DEFAULT_TZ
  const raw = req.nextUrl.searchParams.get('date')
  // Accepts both separators: clients fill this from localDateString(), which emits slashes.
  const date = raw ? normalizeDateParamIso(raw) : todayInTz(tz)
  if (!date) return NextResponse.json({ error: 'Invalid date' }, { status: 400 })

  const repo = await getRepository()
  const failed = new Set<string>()
  const result = await computeEnergyBalance(repo, userId, tz, date, read => { failed.add(read) })
  const body: EnergyBalanceResponse = failed.size > 0 ? { ...result, degraded: [...failed].sort() } : result

  return NextResponse.json<EnergyBalanceResponse>(body, {
    // Folds live today intake/activity totals — must never be served stale. Matches
    // /api/body-metadata's deliberate no-store, not the sibling SWR header.
    headers: { 'Cache-Control': 'private, no-store' },
  })
}

export const GET = withNoStore(getHandler)
