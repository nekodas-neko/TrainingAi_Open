// Heart-rate training zones — One Formula, One Place. The Karvonen (heart-rate
// reserve) max-HR + reserve math was previously inlined in
// app/api/body-battery/route.ts; both now import from here. The zone palette is
// the canonical HR-zone colour set (semantic blue→green→yellow→orange→red),
// defined once and imported wherever HR is coloured by zone.

/** Age-predicted maximal heart rate (classic 220 − age). Falls back to 190 when
 *  age is unknown — matching the body-battery baseline. */
export function hrMaxFromAge(age: number | null | undefined): number {
  return age != null ? 220 - age : 190
}

/**
 * #2182 (owner, 2026-09-09 and 09-17): the ceiling the zones are built on, when a maximal test exists.
 * The owner's own rule, used twice: blend the measured peak of the latest Cooper 12-minute run with
 * the age-predicted max, 50/50 — "treat 175 as the floor and 187 as the top, and choose in between".
 * For the owner today that is (175 + 187) / 2 = 181. With no Cooper test it is the age-predicted max.
 *
 * Derived, not stored (Orchestrator, 2026-10-11, the owner can reverse it): nothing has to be written,
 * and a later Cooper test moves it by itself — say so in the release notes when one does.
 */
export function zoneMaxFromTests(
  ageMax: number,
  tests: readonly CooperPickable[],
): { maxHr: number; cooperPeak: number | null; cooperDate: string | null } {
  const latest = newestFullCooperWithPeak(tests)
  if (!latest) return { maxHr: ageMax, cooperPeak: null, cooperDate: null }
  return { maxHr: Math.round((latest.maxHr! + ageMax) / 2), cooperPeak: latest.maxHr!, cooperDate: latest.date }
}

export interface CooperPickable {
  testType: string
  date: string
  maxHr?: number | null
  durationSec?: number | null
  vo2maxEst?: number | null
}

/** The Cooper 12-minute test is 12 minutes; a row shorter than 90% of that was ended early. */
const COOPER_FULL_FRACTION = 0.9
const COOPER_DURATION_SEC = 12 * 60

/**
 * #4306: a `cooper12` row is a full test when it carries a `vo2maxEst` or ran at least 90% of 12
 * minutes. The guided test saves early-ended runs on purpose (their effort can be kept), and an early
 * run's peak is not a maximal one. `vo2maxEst` is written only for a full, scoreable test; `durationSec`
 * is written on every guided save. Either one proves it, so a full test saved without a distance (no
 * `vo2maxEst`) still counts by its duration.
 */
export function isFullCooperTest(t: CooperPickable): boolean {
  if (t.testType !== 'cooper12') return false
  if (t.vo2maxEst != null && Number.isFinite(t.vo2maxEst) && t.vo2maxEst > 0) return true
  return t.durationSec != null && Number.isFinite(t.durationSec) && t.durationSec >= COOPER_DURATION_SEC * COOPER_FULL_FRACTION
}

/** #4304: the one rule for which Cooper test counts: the newest full `cooper12` row that has a peak.
 *  Same-date ties go to the later row in the list. */
export function newestFullCooperWithPeak<T extends CooperPickable>(tests: readonly T[]): T | null {
  return tests
    .filter(t => isFullCooperTest(t) && t.maxHr != null && Number.isFinite(t.maxHr) && t.maxHr > 0)
    .reduce<T | null>((best, t) => (best == null || t.date >= best.date ? t : best), null)
}

/** The resting heart rate assumed when none has been measured — every resolver falls back to this one. */
export const DEFAULT_RESTING_HR = 60

/** Heart-rate reserve (max − rest), floored at 30 so a bad/low resting value can't
 *  collapse the reserve and make every reading read as max effort. */
export function hrReserve(maxHr: number, restingHr: number): number {
  return Math.max(30, maxHr - restingHr)
}

/** HR-reserve fraction at/under which a reading counts as "at rest" — the single threshold that
 *  distinguishes rest from any movement. Originally a private constant in the Body Battery route
 *  (charge below this, drain above it); shared here so the Activity Score's "moved this hour" signal
 *  uses the exact same rest/active boundary rather than a second invented threshold. Body Battery
 *  itself left it in v7 for resting HR + `WAKING_REST_OFFSET_BPM` (lib/health/body-battery-day.ts,
 *  issue 2235); the Activity score and the HR grade still use this one (issue 2743). */
export const HR_REST_THRESHOLD = 0.05

export interface HrZone {
  id: 1 | 2 | 3 | 4 | 5
  name: string
  /** Inclusive lower bpm bound. */
  minBpm: number
  /** Exclusive upper bpm bound (Infinity for the top zone). */
  maxBpm: number
  /** Semantic zone colour — safe in both light and dark themes. */
  color: string
}

// Fraction-of-reserve lower bounds for each zone (Karvonen). Zone 1 starts at the
// resting HR itself so the whole plausible range is covered.
//
// **TN-78: do NOT move the Light floor to score WHO active minutes — this map is shared.**
// `targetsForRunType` (`packages/shared/src/running/hr-targets.ts`) builds run prescriptions from
// these same bands, so dropping Light to 0.4 takes a RECOVERY run's ceiling from 134 bpm to 106
// with it. That was never the decision, and CI caught it. WHO active-minute accounting has its
// own floor below — `MODERATE_INTENSITY_FRAC` — precisely because the two uses want different
// edges: one is an activity-guideline definition, the other is a training prescription.
const ZONE_DEFS: { id: HrZone['id']; name: string; lowerFrac: number; color: string }[] = [
  { id: 1, name: 'Recovery', lowerFrac: 0.0, color: '#3b82f6' },
  { id: 2, name: 'Light',    lowerFrac: 0.6, color: '#22c55e' },
  { id: 3, name: 'Aerobic',  lowerFrac: 0.7, color: '#eab308' },
  { id: 4, name: 'Hard',     lowerFrac: 0.8, color: '#f97316' },
  { id: 5, name: 'Peak',     lowerFrac: 0.9, color: '#ef4444' },
]

// Zone id → name + colour, independent of any profile (for legends / zone-target bars
// that don't have a bpm context). Same source as the band builder — no second palette.
export const HR_ZONE_META: { id: HrZone['id']; name: string; color: string }[] =
  ZONE_DEFS.map((z) => ({ id: z.id, name: z.name, color: z.color }))

/**
 * Where MODERATE activity begins, as a fraction of heart-rate reserve — ACSM's definition
 * (40-59% HRR), and the owner's decision of 2026-09-27 (TN-78).
 *
 * Deliberately separate from `ZONE_DEFS`. `DEFAULT_ZONE_MINUTES_GOAL` cites WHO's ≥150 min/wk of
 * moderate activity, and that goal used to be scored off the Light band, whose floor sits at 60%
 * — where ACSM puts VIGOROUS. So the target was moderate and the bar was vigorous, and brisk
 * walking could not earn a single minute.
 *
 * Fixing that by moving the Light band would have moved run prescriptions too, since
 * `targetsForRunType` reads the same map: a recovery run's ceiling would have fallen from 134 bpm
 * to 106. Two different questions, two constants.
 */
export const MODERATE_INTENSITY_FRAC = 0.4

/** The bpm at which moderate activity begins for a profile (TN-78). */
export function moderateIntensityBpm({ maxHr, restingHr }: { maxHr: number; restingHr: number }): number {
  return Math.round(restingHr + MODERATE_INTENSITY_FRAC * hrReserve(maxHr, restingHr))
}

/**
 * Where VIGOROUS activity begins, as a fraction of heart-rate reserve: ACSM's vigorous floor
 * (60-89% HRR), completing the definition `MODERATE_INTENSITY_FRAC` took (owner, 2026-10-05, #2198).
 *
 * WHO counts a vigorous minute double toward the weekly moderate-equivalent target. Before this,
 * the two roll-ups each picked a different zone edge for "vigorous" and neither was ACSM's: the
 * Activity score's zone minutes doubled from Zone 3 (70%) and the run plan's "meets 150 min"
 * doubled from Zone 4 (80%). Like the moderate floor, it is a constant, not a zone edge, so run
 * prescriptions (which read the bands) do not move.
 */
export const VIGOROUS_INTENSITY_FRAC = 0.6

/** The bpm at which vigorous activity begins for a profile (#2198). */
export function vigorousIntensityBpm({ maxHr, restingHr }: { maxHr: number; restingHr: number }): number {
  return Math.round(restingHr + VIGOROUS_INTENSITY_FRAC * hrReserve(maxHr, restingHr))
}

/**
 * What a minute in a zone is worth toward WHO's moderate-equivalent minutes, for the roll-ups that
 * only have per-zone totals (zone seconds, the run plan's zone targets): 2 when the whole zone sits
 * at or above `VIGOROUS_INTENSITY_FRAC`, 1 when it sits wholly in [moderate, vigorous), and 0
 * otherwise. Zone 1 spans 0-60% of reserve, so a per-zone total cannot say how much of it was
 * moderate; it scores 0, as it always has. The readings roll-up (`activeMinutesFromReadings`)
 * has the bpm and credits that band.
 */
export function whoMinuteWeightForZone(zoneId: HrZone['id']): 0 | 1 | 2 {
  const def = ZONE_DEFS.find(z => z.id === zoneId)
  if (!def) return 0
  if (def.lowerFrac >= VIGOROUS_INTENSITY_FRAC) return 2
  if (def.lowerFrac >= MODERATE_INTENSITY_FRAC) return 1
  return 0
}

/** Build the five HR zones as absolute bpm bands for a given profile. */
export function computeHrZones({ maxHr, restingHr }: { maxHr: number; restingHr: number }): HrZone[] {
  const reserve = hrReserve(maxHr, restingHr)
  return ZONE_DEFS.map((z, i) => {
    const next = ZONE_DEFS[i + 1]
    return {
      id: z.id,
      name: z.name,
      minBpm: Math.round(restingHr + z.lowerFrac * reserve),
      maxBpm: next ? Math.round(restingHr + next.lowerFrac * reserve) : Infinity,
      color: z.color,
    }
  })
}

/** Which zone a bpm falls into. Clamps below Zone 1 → Zone 1, above → Zone 5, so a
 *  reading is always classified (never null for a plausible bpm). */
export function zoneForBpm(bpm: number, zones: HrZone[]): HrZone {
  for (const z of zones) {
    if (bpm >= z.minBpm && bpm < z.maxBpm) return z
  }
  return bpm < zones[0].minBpm ? zones[0] : zones[zones.length - 1]
}

// ── Interval-walk effort targets (guided interval walking) ─────────────────────
// A fast/slow block has a single reserve-fraction target rather than the five-band
// zone map above: hit ≥ the fast target on fast blocks, stay ≤ the slow target on
// slow blocks. Built on the same Karvonen reserve so there's no second formula.

export type ZoneSegmentKind = 'fast' | 'slow'
export type ZoneVerdict = 'in' | 'push' | 'ease'
export interface ZoneTargets {
  fast: number
  slow: number
  /** Upper edge of the fast block's band, when it has one (TN-25). Optional because a fast target
   *  was a floor for its whole history; without it `classifyZone` behaves exactly as before. */
  fastMax?: number
}

/**
 * The fast block's HR band for a guided interval WALK, as a fraction of max HR (TN-25).
 *
 * **Why % of HRmax and not % of reserve, which every other target here uses.** The walk's fast
 * target was `0.70 × reserve` — 133 bpm for this owner — and it was met on **0 of 44** blocks, with
 * a measured fast-block mean of 98.5. Closing that gap needs a cadence far outside anything ever
 * recorded. The 0.70 reserve fraction is right for the protocol and wrong for this mode: guided
 * interval walking is validated largely in older adults, for whom brisk walking does reach 70% of
 * reserve; a 33-year-old with a 168 max cannot on flat ground.
 *
 * 60–70% of **max** is where *"conversational aerobic"* — the words the session's own copy uses —
 * actually comes from, so this aligns the threshold with the model the prescription is written in.
 * It also decouples the walk from the reserve anchor, which is the coupling TN-30 would otherwise
 * move: `0.70 × reserve` goes 133 → 140 on re-anchoring at 178.
 *
 * **⚠ TN-25 quotes the band as 105–118 bpm.** This returns **101–118** at a 168 max, because it
 * states the standard 0.60 lower edge rather than the entry's rounded figure — 4 bpm apart, and
 * named here rather than silently reconciled. Tighten `WALK_FAST_BAND_PCT_OF_MAX[0]` to 0.625 to
 * match the quote exactly.
 */
export const WALK_FAST_BAND_PCT_OF_MAX: readonly [number, number] = [0.60, 0.70]

/** The fast band in bpm for this user's max HR — `[lower, upper]`, rounded. */
export function walkFastBandBpm(hrMax: number): readonly [number, number] {
  return [
    Math.round(WALK_FAST_BAND_PCT_OF_MAX[0] * hrMax),
    Math.round(WALK_FAST_BAND_PCT_OF_MAX[1] * hrMax),
  ]
}

// `estimateHrMax({age, observed})` used to live here. It returned ANY positive `observed`
// verbatim — no plausibility band, no corroboration — and its callers fed it a bare
// `Math.max` over raw readings, so one artefact became a permanent ceiling. Max-HR
// resolution now happens in exactly one place: `resolveHrProfile` (lib/health/hr-profile.ts),
// which corroborates every observed value through `computeObservedHr` and returns both the
// effort ceiling (`maxHr`) and the reachable-target anchor (`targetAnchorMax`).

/** Karvonen target bpm for a reserve fraction: resting + pct·reserve, rounded. */
export function hrReserveTarget(pct: number, restingHr: number, hrMax: number): number {
  return Math.round(restingHr + pct * hrReserve(hrMax, restingHr))
}

/**
 * Verdict for a live bpm on a fast/slow block: 'in' when meeting the block's target, else 'push'
 * (too low) or 'ease' (too high).
 *
 * TN-25 — a fast block can now be too HOT as well as too cold, when `targets.fastMax` is set. Until
 * it was, the fast verdict was a floor with no ceiling, so the cue could only ever read *push*: it
 * did so on 100% of fast intervals across ten sessions, which is a cue carrying no information.
 * `fastMax` is optional, so a caller that does not set one keeps the old floor-only behaviour.
 */
export function classifyZone(bpm: number, kind: ZoneSegmentKind, targets: ZoneTargets): ZoneVerdict {
  if (kind === 'fast') {
    if (bpm < targets.fast) return 'push'
    return targets.fastMax != null && bpm > targets.fastMax ? 'ease' : 'in'
  }
  return bpm <= targets.slow ? 'in' : 'ease'
}
