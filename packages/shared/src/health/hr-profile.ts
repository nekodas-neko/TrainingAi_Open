import type { WorkoutRepository } from '@/lib/data/repository'
import { todayInTz, shiftDateStr, dateStrMidnightInTz, ageFromDob } from '@trainingai/shared/date-utils'
import { hrMaxFromAge, zoneMaxFromTests, DEFAULT_RESTING_HR } from '@trainingai/shared/health/hr-zones'
import { resolveMaxHr, EMPTY_OBSERVED_HR, type ObservedHrProfile } from '@trainingai/shared/health/observed-hr'
import { meanRestingHr, restingHrWindow } from '@trainingai/shared/health/resting-hr-mean'
import { nightAlgorithmVersion } from '@trainingai/shared/health/per-device-normal'

/** Trailing window the observed max/min is corroborated over. */
export const OBSERVED_WINDOW_DAYS = 90

export interface HrProfile {
  /**
   * The ceiling for %-of-max effort math. Conservative: the observed max is used only when
   * it is reliable AND at least the age-predicted value, because a low observed max usually
   * means you haven't gone hard on a monitored session lately — that must not drag the
   * ceiling down and make ordinary efforts read as maximal.
   */
  maxHr: number
  /**
   * The anchor for *reachable* targets (guided-walk blocks, fitness-test protocols): the
   * corroborated observed max when there is one, else age-predicted.
   *
   * Deliberately a different number from `maxHr`, and that is the whole subtlety here.
   * 220−age reads as a 20-year-old athlete's ceiling, so anchoring walk targets on it puts
   * the fast block out of reach without jogging. But anchoring the *ceiling* on a low
   * observed max would make every hard effort read as >100%. One resolver, two
   * explicitly-named answers — rather than the three accidental ones this replaces.
   */
  targetAnchorMax: number
  restingHr: number
  /** `'default'` means no reading was found in the window and 60 was assumed — every zone
   *  boundary derived from it is a guess, so callers can say so instead of implying data.
   *  `'unavailable'` means the read itself FAILED and 60 was assumed (LA-82) — not "you have no
   *  readings", which is a different thing to tell someone. */
  restingHrSource: 'measured' | 'default' | 'unavailable'
  /** Age-predicted (220 − age), before any observation is considered. */
  estimatedMax: number
  /** Corroborated observed max — null until the profile is reliable. */
  observedMax: number | null
  /** `'estimated-age-unread'` (LA-82): the estimate stands in for an age that could not be READ,
   *  so it is `hrMaxFromAge(null)` — 190 — not this person's 220 − age. For the owner that moves
   *  every zone boundary by 6 bpm, and without its own value it would read exactly like an ordinary
   *  estimate. A provenance value rather than a separate flag, so there is one field to trust. */
  maxHrSource: 'observed' | 'estimated' | 'estimated-age-unread' | 'cooper-blend'
  /** #2182: the latest Cooper 12-minute run's peak, when the ceiling is blended from it. */
  cooperPeak?: number | null
  /** The full spike-rejection detail, for surfaces that want to show their working. */
  observed: ObservedHrProfile
  /** The observed-HR read itself FAILED and `observed` is the empty profile standing in for it —
   *  so `observed.sampleCount === 0` says nothing about whether this person has an HR source. */
  observedUnread?: boolean
  /** The fitness-test read FAILED and the ceiling fell back to the age estimate, so a Cooper test
   *  that exists is not in `maxHr`. */
  fitnessTestsUnread?: boolean
  /** The user (date of birth) read FAILED, so `estimatedMax` is `hrMaxFromAge(null)`. Unlike
   *  `maxHrSource`, this survives a Cooper blend or an observed max winning the ceiling, both of
   *  which are still built on that estimate. */
  userUnread?: boolean
  /** The sleep read FAILED, so the resting mean is keyed by source only, without the algorithm
   *  version. It does not touch `maxHr`, so `maxHrIsUnread` does not count it; a caller that stores
   *  a value built on the resting HR checks it itself (#4546). */
  sleepUnread?: boolean
}

/**
 * Whether `maxHr` is a stand-in for a read that FAILED rather than a value the data supports: the
 * age was unreadable, the observed-HR read failed, or the fitness-test read failed. A day's score
 * stored as final must not carry such a ceiling, because the zone minutes it sets never get redone
 * (#3347 review). A missing profile (the resolver itself threw) counts as unread.
 */
export function maxHrIsUnread(profile: HrProfile | null | undefined): boolean {
  return profile == null
    || profile.maxHrSource === 'estimated-age-unread'
    || profile.observedUnread === true
    || profile.fitnessTestsUnread === true
    || profile.userUnread === true
}

/**
 * The canonical HR profile — the single resolver for max HR, target anchor and resting HR.
 *
 * This replaces three resolvers that disagreed: `hrMaxFromAge` (age only), `resolveMaxHr`
 * (observed only if >= age-predicted) and `estimateHrMax` (observed always, *ungated*). They
 * agreed only by accident — the observed max sat below the age prediction, masking the
 * divergence; the first reading above it would have split them silently.
 *
 * Every observed value comes from the corroboration rules in `observed-hr.ts`, so a stray spike
 * can never move the max: readings outside 30-220 bpm are dropped as sensor errors, and the max
 * is the k-th highest reading rather than the highest, so several corroborating readings are
 * needed to move it. A reading above the age estimate also needs a second day (#5236,
 * `observedHrFromCounts`), because a false run of a few minutes corroborates itself. Before this, two producers took a bare `Math.max` over raw readings and one
 * of them persisted the result, making a single artefact a permanent ceiling.
 *
 * **Those rules now run in SQL, not here** (RV-181). `repo.getObservedHrProfile` returns one row
 * where this used to pull the whole 90-day window — 133,041 rows after the strap merge, on the
 * query that was 51% of all database time. `getObservedHrProfile`'s own comment carries the
 * measurements and the equivalence argument; `observed-hr-sql-equivalence.test.ts` holds the two
 * paths to the same answer.
 *
 * **And the 90 days are merged once per local day, not once per call** (#3774). The window starts
 * at a local midnight and ends at "now", so only today's readings can change it; passing `tz` lets
 * the repository keep the part before today's midnight and read only the rest. Every caller of this
 * resolver shares that one kept part. The answer is identical, not close: see
 * `lib/data/postgres/observed-hr-day-cache.ts`.
 *
 * Resting HR is averaged over a FIXED 28-day window, deliberately not the caller's query
 * range — deriving it from a caller-controlled window shifts the zone boundaries with the
 * range and bakes the shifting bands into the `daily_zone_minutes` cache (review J-2).
 *
 * **`resolveHrProfileWithWindow` is gone with the row fetch.** It existed so `/api/cardio-week`
 * could slice its two 30-day windows out of the 90 days this resolver had already pulled (RV-73),
 * and carried a boundary caveat because slicing a merged 90-day set is not quite the same as
 * merging each window. With no rows to share, that route queries each window directly and the
 * caveat goes with it.
 */
export async function resolveHrProfile(repo: WorkoutRepository, userId: string, tz: string): Promise<HrProfile> {
  const todayIso = todayInTz(tz)
  // Both windows start at a local midnight found by shifting the date string; `midnight − N×86400000`
  // lands a day off around a clock change in a daylight-saving zone (#3220, as #3218 for readiness).
  const restingWindow = restingHrWindow(todayIso)
  const observedFrom = dateStrMidnightInTz(shiftDateStr(todayIso, -OBSERVED_WINDOW_DAYS), tz)
  const observedTo = new Date()

  // LA-82. All three reads are guarded now, not one of three. Every caller of this resolver — the
  // cardio hub among them — is built to degrade on missing data, and an unguarded read made a
  // transient fault in either of these two take the whole screen down instead. What a guard must
  // not do is make a failure look like data, so each failed read is named in its source field.
  const unread = new Set<'user' | 'restingHr' | 'observed'>()
  const failed = (what: 'user' | 'restingHr' | 'observed') => (err: unknown) => {
    console.error(`[hr-profile] ${what} read failed, continuing on a default:`, err)
    unread.add(what)
    return null
  }
  let fitnessTestsUnread = false
  let sleepUnread = false
  const userRead = repo.getUserById(userId).catch(failed('user'))
  // #5236: the observed read needs the age estimate, so it waits for the user.
  const estimateRead = userRead.then((u) => hrMaxFromAge(ageFromDob(u?.dateOfBirth, new Date())))
  const [bodyMetrics, sleepSessions, observed, tests, estimatedMax] = await Promise.all([
    repo.listBodyMetrics(userId, restingWindow.from, restingWindow.to).catch(failed('restingHr')),
    // #3612: the same window's sleep, for each reading's algorithm version. A failed read only loses the
    // version keying: the mean is then per source, exactly as before this read existed.
    Promise.resolve().then(() => repo.listSleepSessions(userId, restingWindow.from, restingWindow.to)).catch((err: unknown) => {
      console.error('[hr-profile] sleep read failed, resting HR keyed by source only:', err)
      sleepUnread = true
      return []
    }),
    estimateRead.then((expectedMax) => repo.getObservedHrProfile(userId, observedFrom, observedTo, tz, expectedMax)).catch((err: unknown) => {
      failed('observed')(err)
      return EMPTY_OBSERVED_HR
    }),
    // #2182: a maximal test sets the ceiling. A failed read falls back to the age estimate, never 0.
    Promise.resolve().then(() => repo.listFitnessTests(userId, '2000-01-01', todayIso)).catch((err: unknown) => {
      console.error('[hr-profile] fitness-test read failed, using the age estimate:', err)
      fitnessTestsUnread = true
      return []
    }),
    estimateRead,
  ])

  // The same mean the running plan's zones are built from (#3216), so the two can't disagree.
  // #3612: of the newest (source, algorithm version) group, as Body Battery's (#3601).
  const measuredRestingHr = meanRestingHr(bodyMetrics ?? [], nightAlgorithmVersion(sleepSessions))
  const restingHr = measuredRestingHr ?? DEFAULT_RESTING_HR

  // #2182: the zone ceiling is the owner's Cooper/age blend when a Cooper test exists (181 today); a
  // reliable observed max above it still wins, as it wins over the age estimate. `targetAnchorMax`,
  // the walk's and the fitness tests' anchor, is untouched: the walk band (TN-25) reads it, and
  // moving it would raise the fast band from [105, 123] to [109, 127].
  const zoneBase = zoneMaxFromTests(estimatedMax, tests ?? [])
  const resolved = resolveMaxHr(observed, zoneBase.maxHr)
  const observedMax = observed.isReliable ? observed.max : null

  return {
    maxHr: resolved.maxUsed,
    targetAnchorMax: observedMax ?? estimatedMax,
    restingHr,
    restingHrSource: unread.has('restingHr') ? 'unavailable' : measuredRestingHr != null ? 'measured' : 'default',
    estimatedMax,
    observedMax,
    maxHrSource: resolved.source === 'observed' ? 'observed'
      : zoneBase.cooperPeak != null ? 'cooper-blend'
      : unread.has('user') ? 'estimated-age-unread' : 'estimated',
    ...(zoneBase.cooperPeak != null ? { cooperPeak: zoneBase.cooperPeak } : {}),
    observed,
    ...(unread.has('observed') ? { observedUnread: true } : {}),
    ...(fitnessTestsUnread ? { fitnessTestsUnread: true } : {}),
    ...(unread.has('user') ? { userUnread: true } : {}),
    ...(sleepUnread ? { sleepUnread: true } : {}),
  }
}

/**
 * **Has anything recorded this person's heart rate?** — the one definition (#2337), so a screen
 * can tell "no zone minutes" from "nothing that could have recorded zone minutes".
 *
 * True when any plausible reading landed in the profile's `OBSERVED_WINDOW_DAYS` window, from any
 * source the window merges (ring, chest strap, Health Connect). It costs nothing extra: every route
 * that reports zone minutes already resolves this profile to draw the zone boundaries.
 *
 * `null` when the read failed: unknown is neither "yes" nor "no", and a caller must not turn a
 * database fault into "you have no heart-rate source". This is the house rule the input layer
 * (`inputs/cascade.ts`) states for a slot — missing is never scored as 0 — applied one level up,
 * to whether there is a source at all.
 */
export function hasHrSource(profile: Pick<HrProfile, 'observed' | 'observedUnread'>): boolean | null {
  if (profile.observedUnread) return null
  return profile.observed.sampleCount > 0
}
