import { NextRequest, NextResponse } from 'next/server'
import { withNoStore } from '@/lib/api/no-store'
import { runReadOnly } from '@/lib/data/postgres/client'
import { DEFAULT_TZ, todayInTz, normalizeDateParamIso } from '@trainingai/shared/date-utils'
import { isTotalsOnlyKey } from '@trainingai/shared/assistant/key'
import { throughAssistantDoor } from '@/lib/api/assistant-door'
import { NUTRITION_DAY_PATH, readNutritionDay, reportLostReads, type LostNutritionReads } from '@/lib/assistant/nutrition-day'

/**
 * #5287. One day's nutrition totals, targets and what is left, for a key that may read only that.
 * `Authorization: Bearer <totals-only key>` is the only way in: a signed-in session does nothing
 * here and every other key is refused like a bad one. It never redirects, has no CORS headers, and
 * reads inside `runReadOnly`. Owner page: `docs/assistant-connection.md`.
 */

const PER_ADDRESS_PER_MINUTE = 30
const PER_KEY_PER_MINUTE = 10

async function getHandler(req: NextRequest): Promise<Response> {
  return throughAssistantDoor(req, {
    url: NUTRITION_DAY_PATH,
    bucket: 'nutrition-day',
    logTag: '[nutrition-day]',
    faultLabel: 'nutrition day request failed',
    perAddressPerMinute: PER_ADDRESS_PER_MINUTE,
    perKeyPerMinute: PER_KEY_PER_MINUTE,
    admits: isTotalsOnlyKey,
  }, async ({ repo, key, user }) => {
    const started = Date.now()
    let ok = false
    try {
      const tz = user.timezone ?? DEFAULT_TZ
      const today = todayInTz(tz)
      const asked = req.nextUrl.searchParams.get('date')
      const date = asked === null ? today : normalizeDateParamIso(asked)
      if (!date) return NextResponse.json({ error: 'The date must be a real day, written YYYY-MM-DD.' }, { status: 400 })
      if (date > today) return NextResponse.json({ error: 'That date is after today. Ask for today or an earlier day.' }, { status: 400 })

      const lost: LostNutritionReads = new Map()
      try {
        const answer = await runReadOnly(() => readNutritionDay(repo, key.userId, tz, date, lost))
        ok = true
        return NextResponse.json(answer)
      } finally {
        // Out here, where the report can be written.
        reportLostReads(key.userId, lost)
      }
    } finally {
      // Never the date asked for, nor a value.
      console.info(`[assistant] at=${new Date().toISOString()} tool=nutrition_day key=${key.id} ms=${Date.now() - started} ok=${ok}`)
    }
  })
}

export const GET = withNoStore(getHandler)
