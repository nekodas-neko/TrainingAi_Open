import { NextResponse } from 'next/server'
import { z } from 'zod'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { collectionTitles } from '@trainingai/shared/collection/titles'
import { rateLimit } from '@/lib/rate-limit'
import { DEFAULT_TZ, todayInTz } from '@trainingai/shared/date-utils'
import { maxCompliantRestGap } from '@trainingai/shared/schedule-utils'
import { earlyDeloadWeekDays } from '@trainingai/shared/phase-engine'
import {
  replayCollection, LADDERS, STEPS_MAX_REST_GAP, SLEEP_MAX_REST_GAP, COLLECTION_RULES_VERSION,
  replayBankCollection, V2_LADDERS, COLLECTION_RULES_VERSION_V2,
  STEPS_UNITS_PER_T1, STEPS_DRAIN_PER_DAY, HEALTH_POINTS_PER_T1, HEALTH_DRAIN_PER_DAY,
  CARDIO_ACTIVITY_TYPES, CARDIO_UNITS_PER_SESSION, CARDIO_UNITS_PER_T1, CARDIO_DRAIN_PER_DAY,
  type CollectionState,
} from '@trainingai/shared/collection/ladder'
import { withNoStore } from '@/lib/api/no-store'

/**
 * LB-60 — the collection engine had no way to be fed.
 *
 * BF-122a shipped `replayCollection` as a pure fold and deliberately no route, which left the fold
 * with no caller anywhere in the repo and BF-122b's widget unstartable: of the four things a
 * `ReplayInput` needs, the client could reach one, over a fixed window, for one of the three
 * ladders.
 *
 * **This returns the three finished `CollectionState`s, not the inputs.** The entry called that
 * preferable and it is: the fold is a shared pure function, and shipping its inputs to the client
 * means two places can disagree about which days paused — which for `pausedDays` is the difference
 * between a rest day the app itself asked for and a missed one.
 */

/**
 * The collection is a replay over ALL history, so there is no window to bound the reads with.
 *
 * **RV-63 proposed a date floor and it is deliberately NOT taken.** `replayCollection` walks every
 * recorded day forward from the beginning; a floor would silently change what the ladder reports for
 * anyone with history behind it, which is a behaviour change wearing a performance fix's clothes.
 * The growth the entry is right to worry about is addressed by the reads being two columns wide (date and steps)
 * rather than by seeing less history — see `listStepTotals`.
 */
const HISTORY_START = '2000-01-01'

// `?fields=v2` is the phone's read: the four v2 ladders and the day, which is all it draws. The three
// v1 replays, v1 `collections`, the scene `titles` and each cat's `from` list are left out, and the v1
// replays are not run. The web app is frozen and reads the full answer, so a request without `fields`
// is exactly the read every earlier caller makes. A request that names `fields` is checked strictly.
const QuerySchema = z.object({ fields: z.literal('v2') }).strict()

async function getHandler(req: Request) {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const params = new URL(req.url).searchParams
  const query = params.has('fields') ? QuerySchema.safeParse(Object.fromEntries(params)) : null
  if (query && !query.success) return NextResponse.json({ error: 'Invalid query' }, { status: 400 })
  const v2Only = query?.success === true

  // RV-63 — the only route in `app/api` that reads ALL history, and the card re-fetches it on every
  // home paint (`cachedFetch` revalidates regardless of TTL, Q-262). The entry noted there is no
  // sibling norm to appeal to, and that is literally true: every other route is windowed, and the
  // split among them tracks nothing. So the rule this establishes is about the read, not the folder
  // — an unbounded replay gets a limit; a windowed read does not. 30/60s matches
  // `weekly-review/month-window`, the nearest aggregate in shape.
  if (!rateLimit(`${userId}:collection`, 30, 60_000)) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }

  const tz = session.user?.timezone ?? DEFAULT_TZ
  const today = todayInTz(tz)
  const repo = await getRepository()

  const [trainedDays, restDays, program, sleepDays, stepTotals, foodDays, weightDays, cardioCounts] = await Promise.all([
    repo.listTrainedDayKeys(userId, tz),
    repo.listRestDays(userId, HISTORY_START, today),
    repo.getActiveProgram(userId),
    // RV-63 — dates only. These were `listBodyMetrics` / `listSleepSessions` in full, 36 and 25
    // columns, immediately projected to `.map(x => x.date)`. The `> 0` predicate moved into SQL with
    // them, so the filter below is gone rather than relocated.
    repo.listSleepDayKeys(userId, HISTORY_START, today),
    // PS-49 — v2's faucets. The step days v1 replays are these totals' dates: one read, not two.
    repo.listStepTotals(userId, HISTORY_START, today),
    repo.listFoodLogDayKeys(userId, HISTORY_START, today),
    repo.listWeightDayKeys(userId, HISTORY_START, today),
    repo.listCardioSessionCounts(userId, HISTORY_START, today, CARDIO_ACTIVITY_TYPES),
  ])

  // `pausedDays` is compliance the app itself asked for, so that following its instructions never
  // costs the user cats. Two sources, and only two exist:
  //
  //  · the rest days the user chose (`listRestDays`) — the app's own record of a compliant rest;
  //  · the confirmed early-deload week, which `confirm-early-deload` stamps onto the program as a
  //    dated 7-day span. That span is the only DATED record of a deload anywhere in the schema.
  //
  // **A deload PHASE is still not in here, and it cannot be** (LA-76): `program_phases` measures a
  // phase in CYCLES, not dates, so there is no interval to read — resolving one means replaying the
  // phase engine per day across all history. `workout_sessions.phase_type` records which sessions
  // fell in a deload, but a deload day you TRAINED is already a faucet day and needs no pause; what
  // a pause is for is the days you did not train, and a set of isolated stamped sessions cannot say
  // where those intervals began or ended.
  const stepDays = v2Only ? [] : stepTotals.map(r => r.date).sort((x, y) => y.localeCompare(x))
  const pausedDays = [...restDays, ...earlyDeloadWeekDays(program ?? {})]

  // A faucet day for these two is a day that was RECORDED, not one above a bar — see the note in
  // `ladder.ts`. Measured before wiring this up: only 35 of the owner's 130 step-days reach 8,000,
  // so a threshold would decay the steps ladder most weeks, against the engine's own instruction
  // not to manufacture tension there. The `> 0` predicate now lives in the reads above.

  const collections: Record<'workout' | 'steps' | 'sleep', CollectionState> | null = v2Only ? null : {
    workout: replayCollection({
      days: trainedDays,
      ladder: LADDERS.workout,
      // The one ladder with a schedule to derive an allowance from. `maxCompliantRestGap` falls
      // back to one rest day when there is no schedule, which is the same answer the streak already
      // assumed for an unscheduled user.
      maxRestGap: maxCompliantRestGap(program),
      pausedDays,
      today,
    }),
    steps: replayCollection({
      days: stepDays, ladder: LADDERS.steps, maxRestGap: STEPS_MAX_REST_GAP, pausedDays, today,
    }),
    sleep: replayCollection({
      days: sleepDays, ladder: LADDERS.sleep, maxRestGap: SLEEP_MAX_REST_GAP, pausedDays, today,
    }),
  }

  // PS-49 — collection rules v2, BESIDE v1 rather than instead of it: the current surface reads
  // `collections`, so nothing the owner sees changes until the surface switches to `v2` (#2187).
  // That switch re-scores his whole history, which he accepted on 2026-10-05 (#2085 ④).
  const healthPoints = new Map<string, number>()
  for (const day of [...sleepDays, ...foodDays, ...weightDays]) healthPoints.set(day, (healthPoints.get(day) ?? 0) + 1)
  const v2 = {
    rulesVersion: COLLECTION_RULES_VERSION_V2,
    collections: {
      // The Tank keeps the rest-allowance decay: a constant drain would punish a lighter schedule
      // on the days its plan says to rest.
      workout: replayCollection({ days: trainedDays, ladder: V2_LADDERS.workout, maxRestGap: maxCompliantRestGap(program), pausedDays, today }),
      steps: replayBankCollection({
        gains: new Map(stepTotals.map(r => [r.date, r.steps])), ladder: V2_LADDERS.steps,
        unitsPerT1: STEPS_UNITS_PER_T1, drainPerDay: STEPS_DRAIN_PER_DAY, today,
      }),
      health: replayBankCollection({
        gains: healthPoints, ladder: V2_LADDERS.health,
        unitsPerT1: HEALTH_POINTS_PER_T1, drainPerDay: HEALTH_DRAIN_PER_DAY, today,
      }),
      // The Rogue: 1 session = 1 T1, draining ⅕ a session a day — provisional (#2085 ②).
      cardio: replayBankCollection({
        gains: new Map(cardioCounts.map(r => [r.date, r.sessions * CARDIO_UNITS_PER_SESSION])), ladder: V2_LADDERS.cardio,
        unitsPerT1: CARDIO_UNITS_PER_T1, drainPerDay: CARDIO_DRAIN_PER_DAY, today,
      }),
    },
  }
  if (v2Only) {
    // Nothing on the phone reads a cat's `from` list, so it is not sent here.
    const lean = Object.fromEntries(
      Object.entries(v2.collections).map(([key, state]) => [
        key,
        { ...state, cats: state.cats?.map(({ from: _from, ...cat }) => cat) },
      ]),
    )
    return NextResponse.json(
      { today, v2: { rulesVersion: v2.rulesVersion, collections: lean } },
      { headers: { 'Cache-Control': 'private, no-store' } },
    )
  }
  // #2189. The scene titles, derived from the replays above (their `reached` high-water marks).
  // Never stored; nothing on `/collection` reads them yet — the scene picker is the surface half.
  const titles = collectionTitles(v2.collections)

  return NextResponse.json(
    // `rulesVersion` rides along so a cached collection and a live one cannot straddle a threshold
    // change unnoticed — the cache half of `ladder.ts`'s versioning note. `no-store` is the other
    // half: this route is replayed from history on every read and must never be served stale.
    { collections, rulesVersion: COLLECTION_RULES_VERSION, today, v2: { ...v2, titles } },
    { headers: { 'Cache-Control': 'private, no-store' } },
  )
}

export const GET = withNoStore(getHandler)
