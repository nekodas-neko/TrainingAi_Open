// app/api/hr-ingest/route.ts
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { auth } from '@/auth'
import { getRepositoryAsync } from '@/lib/data'
import { settleBodyBatteryDaysSoon } from '@/lib/health/body-battery-settle'
import { rateLimit, rateLimitRetryAfterSeconds } from '@/lib/rate-limit'
import {
  MIN_PLAUSIBLE_BPM, MAX_PLAUSIBLE_BPM,
  MIN_PLAUSIBLE_RR_MS, MAX_PLAUSIBLE_RR_MS,
  rrContradictsBpm,
} from '@trainingai/shared/validation/plausibility'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { MAX_RR_PER_SAMPLE, RR_RETENTION_DAYS } from '@trainingai/shared/devices/hr-sample-limits'
import { toAestDay, DEFAULT_TZ } from '@trainingai/shared/date-utils'
import { deviceTimeRefusal } from '@trainingai/shared/validation/ingest-clock'

// 2,000 samples of `{at, bpm, rr[<=16]}` is ~240 KB of JSON at the schema's own limit. 512 KB
// matches the `oura-ble/samples` sibling.
const MAX_BODY_BYTES = 512 * 1024

// The per-sample RR cap is shared with the phone's outbox: see `MAX_RR_PER_SAMPLE`. It is not the DoS
// bound: `readJsonLimited(req, MAX_BODY_BYTES)` rejects at 512 KB before parsing.

// Structural validation only — value ranges are filtered per-sample below, never rejected as a
// batch. The H10 routinely emits bpm=0 during signal acquisition at strap-on and RR artifacts
// during poor contact; one such sample must not Zod-reject an entire 40-sample flush (the client
// swallows the 400 and drops the batch — the classic poison-pill class, review G-2). The .max()
// caps stay structural (payload-size / DoS protection).
const BodySchema = z.object({
  samples: z.array(z.object({
    // SEC-I1: bound `at` structurally — an unbounded epoch (`> 8.64e15`) makes
    // `new Date(at)` Invalid and 500s the driver. This cap is DoS-only (real
    // timestamps are ~1.7e12); a bad-but-valid clock is filtered per-sample below,
    // never batch-rejected (poison-pill rule G-2).
    at: z.number().int().min(0).max(8_640_000_000_000_000), // epoch ms (client receive time)
    bpm: z.number().int(),
    rr: z.array(z.number().int()).max(MAX_RR_PER_SAMPLE).optional(),  // ms per beat
  })).min(1).max(2000),
})

const BPM_MIN = MIN_PLAUSIBLE_BPM, BPM_MAX = MAX_PLAUSIBLE_BPM
const RR_MIN = MIN_PLAUSIBLE_RR_MS, RR_MAX = MAX_PLAUSIBLE_RR_MS
// The backwards walk may only be moved by an interval that could be real elapsed time. `rr` is
// `z.number().int()`, so a NEGATIVE artifact walks the cursor FORWARD past the packet's own
// timestamp — planting later beats in the future, where the `inWindow` filter (which only ever
// sees `s.at`) cannot reach them. The ceiling is deliberately far above RR_MAX: an interval of
// 5 s is out of band as a heartbeat but is still real elapsed time and must move the cursor.
const RR_WALK_MAX_MS = 60_000
// SEC-I1: reject timestamps a bad phone clock (or a crafted call) would plant far
// outside the window the strap could actually cover. Dropped per-sample, so one bad
// row doesn't lose the flush, and counted in the answer so the phone keeps them (#5008).
// A strap backlog can be days or weeks old (a phone with no signal), so anything the server still
// keeps is accepted (`deviceTimeRefusal`). Beat intervals are kept for less long.
const DAY_MS = 24 * 60 * 60_000
const RR_PAST_TOLERANCE_MS = (RR_RETENTION_DAYS - 1) * DAY_MS

export async function POST(req: Request) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const userId = session.user.id
  if (!rateLimit(`hr-ingest:${userId}`, 120, 60_000)) {
    return NextResponse.json({ error: 'Too many requests' }, {
      status: 429, headers: { 'Retry-After': String(rateLimitRetryAfterSeconds(`hr-ingest:${userId}`, 60_000)) },
    })
  }
  const read = await readJsonLimited(req, MAX_BODY_BYTES)
  if (!read.ok) {
    return read.reason === 'too_large'
      ? NextResponse.json({ error: 'Request too large' }, { status: 413 })
      : NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  const parsed = BodySchema.safeParse(read.body)
  if (!parsed.success) return NextResponse.json({ error: 'Invalid payload' }, { status: 400 })

  const repo = await getRepositoryAsync()
  const now = Date.now()
  const rrOldest = now - RR_PAST_TOLERANCE_MS
  const samples = parsed.data.samples.filter(s => !deviceTimeRefusal(s.at, now))
  const refusedOld = parsed.data.samples.filter(s => deviceTimeRefusal(s.at, now) === 'old').length
  const refusedFuture = parsed.data.samples.filter(s => deviceTimeRefusal(s.at, now) === 'ahead').length
  // On an exact-timestamp collision the strap's reading replaces what is stored, and the same reading
  // sent again changes nothing. The read-side bucket precedence is the real merge rule.
  const hrSamples = samples
    .filter(s => s.bpm >= BPM_MIN && s.bpm <= BPM_MAX)
    .map(s => ({ timestamp: new Date(s.at), bpm: s.bpm, source: 'chest_strap' as const }))
  if (hrSamples.length > 0) {
    await repo.upsertOuraHeartrate(userId, hrSamples)
    // #2439. A day's time-in-zone is cached the first time it is read and trusted afterwards, and
    // this route accepts samples up to months old: a strap backlog (phone offline overnight,
    // then a flush) for a day that was already read would leave its split stale for good. The
    // rollup and the Health Connect writer drop the cached days their data touches; a ring user
    // never noticed because the rollup wipes the last 14 on every pass. After the write, never
    // before, so a read in between cannot recompute from rows about to change. The day is the
    // user's, because that is how the cache is keyed.
    const earliest = hrSamples.reduce((min, r) => Math.min(min, r.timestamp.getTime()), Infinity)
    const tz = session.user.timezone ?? DEFAULT_TZ
    await repo.dropZoneMinutesFrom(userId, toAestDay(new Date(earliest), tz), tz)
  }

  // Reconstruct per-beat wall-clock times by walking BACKWARDS from the packet
  // receive time: the last RR ended at `at`, the one before ended rr[last] earlier.
  // The cursor advances by every reported beat (elapsed time is still real), but only
  // physiologically plausible intervals are stored — one artifact drops itself, not the batch.
  const rrRows: { at: Date; rrMs: number }[] = []
  for (const s of samples) {
    if (!s.rr?.length) continue
    if (rrContradictsBpm(s.rr, s.bpm)) continue
    let end = s.at
    for (let i = s.rr.length - 1; i >= 0; i--) {
      const rrMs = s.rr[i]
      if (rrMs >= RR_MIN && rrMs <= RR_MAX && end >= rrOldest) rrRows.push({ at: new Date(end), rrMs })
      if (rrMs > 0 && rrMs <= RR_WALK_MAX_MS) end -= rrMs
    }
  }
  if (rrRows.length > 0) await repo.insertRrIntervals(userId, rrRows)

  // #3925: heart rate for a day already over makes it due again.
  settleBodyBatteryDaysSoon(repo, userId, session.user.timezone)

  return NextResponse.json({ ok: true, stored: hrSamples.length, rrStored: rrRows.length, refusedOld, refusedFuture })
}
