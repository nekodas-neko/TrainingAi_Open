import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { formatInTimeZone } from 'date-fns-tz'
import { subDays } from 'date-fns'
import { todayInTz, DEFAULT_TZ } from '@trainingai/shared/date-utils'
import { computeSleepStartConsistency } from '@trainingai/shared/health/sleep-consistency'
import { nightSessions, canonicalNightsByDate } from '@trainingai/shared/health/sleep-night'
import { isPartialNight } from '@trainingai/shared/health/partial-night'
import { withNoStore } from '@/lib/api/no-store'

const FALLBACK_HOUR = 22
const FALLBACK_MINUTE = 0

async function getHandler() {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const tz = session.user?.timezone ?? DEFAULT_TZ
  const repo = await getRepository()

  const today = todayInTz(tz)
  const since = formatInTimeZone(subDays(new Date(), 14), tz, 'yyyy-MM-dd')

  const sleepSessions = await repo.listSleepSessions(userId, since, today)
  // The estimate is "when does this person go to bed", so it must average the start of NIGHTS
  // (Q-76). A 19:14 evening bout is a `sleepStart` like any other to the raw list, and it drags the
  // mean an hour earlier — the one thing this route exists to get right. `nightSessions` also
  // reassembles a night split by a wake-up, so its start is the real bedtime rather than the
  // 02:23 restart.
  // Q-519 — a night the ring did not observe until 4 am reads as a 4 am bedtime, and one such night
  // moves this 14-day mean by ~23 minutes for a fortnight. `manualSleepStart` is the bedtime the
  // user remembers for exactly that case, and **this route is the only place it is read**: the
  // measured window stays measured everywhere else, which is what keeps a remembered 23:00 from
  // turning a 3-hour night into 9 hours at 34% efficiency
  // (docs/reviews/2026-08-26-manual-bedtime-write-audit.md).
  //
  // Read AFTER `nightSessions` rather than before: the aggregation picks which rows are one night
  // and which are naps, and a manual value substituted first would be attached to whatever survived
  // that. The aggregate carries the field through from its first window, so the night it lands on is
  // the night the user answered about.
  //
  // One night per date, the one the Sleep score grades (#3662): a four-hour daytime rest counts as
  // a night period, and averaged in beside that date's real night it moved the estimate by most of
  // an hour for two weeks.
  const { meanMinutesFromNoon } = computeSleepStartConsistency(
    // #2265: a night the owner marked partial has the wrong bedtime unless they also remembered the
    // real one (`manualSleepStart`), in which case that is the bedtime. Otherwise it is skipped.
    canonicalNightsByDate(nightSessions(sleepSessions, tz), tz)
      .filter(s => !isPartialNight(s) || s.manualSleepStart != null)
      .map(s => (s.manualSleepStart ?? s.sleepStart).toISOString()),
    tz,
  )

  let bedtimeHour = FALLBACK_HOUR
  let bedtimeMinute = FALLBACK_MINUTE
  if (meanMinutesFromNoon != null) {
    const minutesSinceMidnight = (Math.round(meanMinutesFromNoon) + 720 + 1440) % 1440
    bedtimeHour = Math.floor(minutesSinceMidnight / 60)
    bedtimeMinute = minutesSinceMidnight % 60
  }

  return NextResponse.json({ bedtimeHour, bedtimeMinute }, { headers: { 'Cache-Control': 'private, no-store' } })
}

export const GET = withNoStore(getHandler)
