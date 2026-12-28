import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { getRepositoryAsync } from '@/lib/data'
import { computeBodyComposition, hasValidImpedance, resolveCompositionInputs, type CompositionSkipReason } from '@/lib/scale-ble/composition'
import { ageFromDob, DEFAULT_TZ } from '@trainingai/shared/date-utils'
import { applyScaleReadingToBodyMetrics } from '@/lib/scale-ble/apply-reading'
import { numericRouteId, tooManyRequests } from '@/lib/api/route-errors'
import { rateLimit } from '@/lib/rate-limit'

// Confirms a pending scale reading (staged by the anomaly check because it looked like a big
// jump from the account's usual weight) — runs the same composition calc + body_metrics upsert
// the normal path would have run immediately, now that the account owner has confirmed it's them.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const userId = session.user.id
  if (!rateLimit(`${userId}:scale-ble-confirm`, 30, 60_000)) return tooManyRequests()

  // BF-53 — `scale_raw_samples.id` is a `bigserial`, so the UUID guard that used to sit here
  // rejected every real request before the numeric check written for it could run.
  const { id: idParam } = await params
  const parsedId = numericRouteId(idParam)
  if (!parsedId.ok) return parsedId.response
  const id = parsedId.id

  const repo = await getRepositoryAsync()
  const row = await repo.confirmScaleSample(userId, id)
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const decoded = row.decoded as { weightKg?: number; impedanceOhmsA?: number; impedanceOhmsB?: number } | null
  if (typeof decoded?.weightKg !== 'number' || typeof decoded.impedanceOhmsA !== 'number' || typeof decoded.impedanceOhmsB !== 'number') {
    return NextResponse.json({ error: 'Reading missing decode data' }, { status: 500 })
  }

  const user = await repo.getUserById(userId)
  const tz = user?.timezone ?? DEFAULT_TZ
  const impedanceOhms = (decoded.impedanceOhmsA + decoded.impedanceOhmsB) / 2
  const profile = resolveCompositionInputs(user, ageFromDob(user?.dateOfBirth, new Date()))

  const impedanceValid = hasValidImpedance(impedanceOhms)
  const composition = impedanceValid && profile
    ? computeBodyComposition({ weightKg: decoded.weightKg, impedanceOhms, ...profile })
    : null
  const skipReason: CompositionSkipReason | null = impedanceValid ? (profile ? null : 'profile') : 'impedance'

  // Q-25: `row.measuredAt`, never today. A pending reading is confirmed whenever the owner next
  // opens the app — potentially days after the anomaly gate staged it — so keying this write on
  // today filed the weigh-in against the wrong day almost every time it was used.
  const { trendUpdated } = await applyScaleReadingToBodyMetrics(repo, userId, {
    measuredAt: row.measuredAt, tz, weightKg: decoded.weightKg, composition, profile,
  })

  return NextResponse.json({
    status: 'confirmed', weightKg: decoded.weightKg,
    // See the note in /api/scale-ble/samples — widened to cover an incomplete profile (PS-33).
    compositionSkipped: composition == null,
    compositionSkippedReason: skipReason,
    // See the note in /api/scale-ble/samples — the wire name is kept; the
    // meaning is "trend unchanged", which is what its toast copy actually says.
    isAdditionalReadingForDay: !trendUpdated,
  })
}
