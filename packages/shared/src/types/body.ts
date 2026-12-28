import type { NightHrvMethod } from '../health/night-hrv-method'

export interface BodyMetrics {
  id: string
  userId: string
  date: string           // ISO date "YYYY-MM-DD"
  weightKg?: number
  bodyFatPct?: number
  calories?: number
  proteinG?: number
  carbsG?: number
  fatG?: number
  steps?: number
  distanceKm?: number
  restingHeartRate?: number
  hrvMs?: number
  spo2Pct?: number
  waterMl?: number
  activeCalories?: number
  waistCm?: number
  chestCm?: number
  armCm?: number
  thighCm?: number
  hipCm?: number
  neckCm?: number
  // Direct-BLE scale composition (migration 155) — our own BIA formula, not Renpho's.
  skeletalMusclePct?: number
  fatFreeMassKg?: number
  subcutaneousFatPct?: number
  visceralFatIndex?: number
  bodyWaterPct?: number
  muscleMassKg?: number
  boneMassKg?: number
  proteinPct?: number
  bmrKcal?: number
  metabolicAge?: number
  createdAt: Date
  /**
   * READ-ONLY provenance for `bodyFatPct` — `source_map->>'body_fat_pct'`, undefined for every row
   * written before provenance was recorded. It exists so a consumer can apply the DEXA calibration
   * (BF-2), which is per instrument: a reading from an uncalibrated or unknown scale must be left
   * alone rather than corrected on a guess.
   *
   * **Never written.** `upsertBodyMetrics` maps an explicit column list
   * (`BODY_METRICS_SOURCE_COLS`) and takes its provenance from its own `source` argument, so a
   * value set here is ignored rather than persisted.
   */
  bodyFatSource?: string
  /**
   * #2984. READ-ONLY provenance for `hrvMs` and `restingHeartRate` (`source_map->>'hrv_ms'`,
   * `source_map->>'resting_heart_rate'`), so readiness can learn a normal per device: an
   * `oura_cloud` night is judged against `oura_cloud` nights, never the ring's. Never written, for
   * the same reason as `bodyFatSource`.
   */
  hrvSource?: string
  /** #3376. READ-ONLY: how `hrvMs` was reached — the median of a series, or the source's own nightly
   *  average when it sent no usable series (`night-hrv-method.ts`). Undefined when unmarked. Never written. */
  hrvMethod?: NightHrvMethod
  restingHeartRateSource?: string
  /** #2825. READ-ONLY provenance for `steps` and `spo2Pct` (`source_map->>'steps'`,
   *  `source_map->>'spo2_pct'`), for the same per-device normal. Never written. */
  stepsSource?: string
  spo2Source?: string
  /**
   * #5238. Read: the devices' own count while a typed number is stored. Written: that count as the
   * screen a number was typed on showed it, which decides whether the number is a floor.
   */
  stepsDevice?: number
}

export interface ActivityLog {
  id: string
  userId: string
  date: string           // ISO date "YYYY-MM-DD"
  activityType: string   // FK to activity_types.id
  title: string
  startTime?: string     // "HH:MM"
  endTime?: string       // "HH:MM"
  durationMin?: number
  distanceKm?: number
  caloriesBurned?: number
  avgHr?: number
  maxHr?: number
  steps?: number
  notes?: string
  routePolyline?: string
  splits?: { km: number; paceSec: number }[]
  bestEfforts?: Record<string, number>
  paceSeries?: { tSec: number; paceSec: number }[]
  avgPaceSecPerKm?: number
  elevationGainM?: number
  elevationLossM?: number
  elevationProfile?: { distKm: number; eleM: number }[]
  /** Average cadence, steps/min, across locomotor readings only (pauses excluded). */
  cadenceSpm?: number
  cadenceSeries?: { tSec: number; spm: number }[]
  /** Which sensor measured it — the two derivations are independent, so provenance is
   *  needed to interpret the value or compare it against a later reading. */
  cadenceSource?: 'ring' | 'strap'
  /** Per-segment stats for a guided interval walk (see lib/walk/segment-stats.ts). */
  segments?: {
    index: number; setNumber: number; kind: 'warmup' | 'fast' | 'slow' | 'cooldown'
    startSec: number; endSec: number
    avgHr: number | null; maxHr: number | null; hrAtStart: number | null
    avgPaceSecPerKm: number | null; distanceKm: number | null; avgCadenceSpm: number | null
    // LA-48. Optional because pre-2026-09-14 walks have no `steps` key — see schema.ts.
    steps?: number | null
    // Issue 2242 (LA-48). Optional, and ABSENT (never 0) on walks saved before this and on segments the
    // pacer never judged. Counts are seconds the walker was shown each band; adherence is derived once
    // in `packages/shared/src/health/pacer-adherence.ts`.
    pacerSignal?: 'cadence' | 'speed' | 'hr' | null
    pacerAdherence?: number | null
    pacerTicks?: { green: number; amber: number; red: number; stopped: number } | null
  }[]
  /** #3044. Set when the session was imported from another app, e.g. `health_connect`; absent for a
   *  session logged in the app. Read-only provenance: the energy budget prefers an in-app log over
   *  an imported one that overlaps it (`budgetActivityLogs`). */
  externalSource?: string
  createdAt: Date
}

export interface ActivityType {
  id: string
  label: string
  icon: string
  isDistanceBased: boolean
  sortOrder: number
}

/**
 * TN-81 — the app's announced verdict on a night, with the evidence frozen beside it.
 *
 * `components` and `bands` are a snapshot, not a convenience: `sleep_score` is computed on read
 * and stored nowhere, so an outcome-only record would let a later scoring change rewrite what a
 * correction was disagreeing with. A correction whose paired verdict is not pinned is not evidence.
 */
export interface SleepVerdictRecord {
  date: string
  verdict: 'normal' | 'poor' | 'good'
  /** Which components were outside their band. Empty on a `normal` verdict. */
  triggered: string[]
  components: { durationHours: number | null; onsetMinutes: number | null; efficiency: number | null }
  bands: {
    durationLow: number | null; durationHigh: number | null
    onsetLow: number | null; onsetHigh: number | null
    efficiencyLow: number | null; efficiencyHigh: number | null
    /**
     * #2094: each band's median, so a correction can be asked how far from centre the night sat,
     * not only which edge it crossed. `null` on every verdict stored before the column existed:
     * its trailing window has moved, so the middle it was judged against cannot be recovered.
     */
    durationMedian: number | null; onsetMedian: number | null; efficiencyMedian: number | null
  }
  baselineNights: number
  modelVersion: number
  /** Silence stays `none` — never promoted to agreement (TN-57). */
  responseState: 'none' | 'acknowledged' | 'corrected'
}

/**
 * #2105 — the app's verdict on whether a day's readiness score was unusual, with the evidence
 * frozen beside it.
 *
 * `score`, `band` and `contributors` are a snapshot: `oura_daily_derived.readiness_*` is rewritten
 * on every readiness read and re-scored by every model change, so a rating stored against the live
 * row would end up answering a number that was never shown.
 */
export interface ReadinessVerdictRecord {
  /** The readiness day, `YYYY-MM-DD` — the same key as `oura_daily_derived.day`. */
  date: string
  verdict: 'normal' | 'poor' | 'good'
  score: number
  band: { median: number; low: number; high: number }
  baselineDays: number
  /** How many of `baselineDays` were scored by the same readiness model as `score`. */
  baselineSameVersionDays: number
  /** `oura_daily_derived.readiness_contributors` as it stood when the verdict was made. */
  contributors: Record<string, unknown>
  /** `model_versions.readiness` that produced `score`. */
  readinessModelVersion: string
  /** Version of the outlier rule (`READINESS_VERDICT_MODEL_VERSION`). */
  modelVersion: number
  /** `none` until he rates the day or dismisses the prompt. Silence is never promoted to an answer. */
  responseState: 'none' | 'rated' | 'dismissed'
}

/** #2377. The four sub-pillars of the #2356 readiness tree (owner, 2026-10-06). */
export type ShadowReadinessPillar = 'sleep' | 'heart' | 'activity' | 'body'

/** #2377. Readiness-tree maturity: 0–13 valid days learning, 14–29 provisional, 30+ settled. */
export type ShadowReadinessStage = 'learning' | 'provisional' | 'settled'

/**
 * #2377 — one day of the #2356 pillar readiness model, computed beside the live score and shown
 * nowhere (`shadow_readiness`). One row per (date, modelVersion): a new model version is stored
 * beside the old, and a recompute of the same version replaces its own row.
 *
 * Every score is 0–100 or `null` for "could not be scored", never a stand-in 0 or 50.
 */
export interface ShadowReadinessRecord {
  /** The readiness day, `YYYY-MM-DD` — the same key as `oura_daily_derived.day`. */
  date: string
  /** Version of the shadow model (weights, curves, references) that produced this row. */
  modelVersion: number
  shadowReadiness: number | null
  pillars: Record<ShadowReadinessPillar, number | null>
  /** Per pillar: effective weight, units scored and dropped. Shape owned by the scorer. */
  pillarDetail: Record<string, unknown>
  /** Unit results keyed by a stable unit id (`sleep.duration`, …). Shape owned by the scorer. */
  units: Record<string, unknown>
  /** The least mature of the units that scored. */
  maturityStage: ShadowReadinessStage
  /** Last calendar day whose daytime data any unit read, `YYYY-MM-DD`. Always before `date`
   *  (enforced by the table); null when no unit read daytime data. */
  inputsThrough: string | null
  /** The live readiness when this row was computed, and its model version — frozen, because
   *  `oura_daily_derived.readiness_score` is rewritten on every read. */
  liveReadiness: number | null
  liveModelVersion: string | null
  /** `daily` = the day's own run; `replay` = back-filled from stored history. */
  computedBy: 'daily' | 'replay'
}

export interface SleepSession {
  id: string
  userId: string
  date: string           // YYYY-MM-DD (wake-up date)
  sleepStart: Date       // full timestamp
  sleepEnd: Date
  durationHours?: number
  deepSleepHours?: number
  remSleepHours?: number
  lightSleepHours?: number
  awakHours?: number
  createdAt: Date
  // Oura Ring enriched fields (migrations 085/088)
  ouraId?: string | null
  efficiency?: number | null         // 0-100 %
  onsetLatencySec?: number | null    // seconds to fall asleep
  averageHrvMs?: number | null       // rMSSD during sleep (ms)
  /**
   * #3374 — OUR overnight HRV (the median of the source's series), beside the source's `averageHrvMs`,
   * never in place of it. Set on the night's main period only; null where there was no usable series.
   * The Sleep Score reads it first (`sleepNightHrv`). `/api/sleep-sessions` and the Coach tool send a
   * field of the same name that is `body_metrics.hrv_ms` instead.
   */
  overnightHrvMs?: number | null
  avgHeartRate?: number | null       // bpm
  lowestHeartRate?: number | null    // bpm (proxy for resting HR)
  restlessPeriods?: number | null
  sleepScore?: number | null         // 0-100 from Oura daily_sleep
  respiratoryRate?: number | null    // breaths/min
  sleepPhase5Min?: string | null     // 5-min stage codes: 1=deep 2=light 3=REM 4=awake
  timeInBedHours?: number | null     // migration 112
  /**
   * #2984. READ-ONLY provenance for `durationHours` and `respiratoryRate` (`source_map->>'…'`, or
   * `manual` for a night the user entered), so readiness learns its sleep and breathing normals per
   * device. Never written: the sleep upserts take provenance from their own `source` argument.
   */
  durationSource?: string
  respiratoryRateSource?: string
  /**
   * #3001. READ-ONLY provenance for `averageHrvMs` and `avgHeartRate` (`source_map->>'average_hrv_ms'`
   * and `'avg_heart_rate'`, or `manual`), so the Sleep Score learns its HRV and heart-rate normals per
   * device. Never written, for the same reason as `durationSource`.
   */
  hrvSource?: string
  avgHeartRateSource?: string
  /**
   * Q-519 — a bedtime the user remembers for a night the ring did not observe.
   *
   * **Read only by the bedtime estimate.** It is deliberately not `sleepStart`, and the distinction
   * is load-bearing rather than tidy: `aggregateNight` derives time-in-bed and efficiency from
   * `sleepEnd − sleepStart`, the daytime-HRV model decides which samples are "nightly" by window
   * membership, and the sleep list's night grouping (`groupSleepPeriods`) joins windows within 3 h
   * of each other. Widening
   * the measured window with a remembered time turned a 3 h 5 m night into 9.05 h at 34% efficiency
   * and moved five awake hours into a training set — see
   * `docs/reviews/2026-08-26-manual-bedtime-write-audit.md`.
   *
   * The per-field source merge exists to let a better *measurement* of the same quantity win. This
   * is a different quantity, so it never enters that merge.
   */
  manualSleepStart?: Date | null     // migration 233
  /**
   * #2338 — a night the user ENTERED (bed time → wake time), not one a device measured. Distinct from
   * `manualSleepStart`, which corrects one field of a measured night. `listSleepSessions` drops a
   * manual night whenever a device recorded the same night (`preferDeviceNights`), so a consumer only
   * ever sees one where nothing measured it.
   */
  manualEntry?: boolean
  /**
   * #2265 — when the owner marked this night partial (the ring came off or went on late). Non-null
   * keeps the night's physiology in the scores and normals and takes its duration-derived metrics
   * out; see `packages/shared/src/health/partial-night.ts`. Null or absent: not marked.
   */
  partialNightAt?: Date | null
  /**
   * #3057 — Oura Cloud's type for this period (`oura_cloud_sleep_periods.sleep_type`, joined on
   * `oura_id`): `long_sleep`, `sleep`, `late_nap`. Null on every row that is not from the Cloud feed.
   * Read only by `ouraSecondaryPeriods`, which keeps a non-`long_sleep` period beside a `long_sleep` out of
   * the night.
   */
  ouraSleepType?: string | null
  /**
   * #3075 stage 3 — READ-ONLY, computed on read, never stored. When sleep began and ended on an Oura
   * Cloud night, from its 30-second hypnogram (first and last non-awake epoch); `sleepStart` and
   * `sleepEnd` stay the bed window, which is what the row's unique key and the night grouping use.
   * Absent on every row without a usable hypnogram, which keeps the bed window.
   */
  onsetAt?: Date
  finalWakeAt?: Date
  /** #3075 stage 3 — awake runs between onset and final wake, computed from the same hypnogram. Absent likewise. */
  computedAwakenings?: number
  /**
   * #3075 stage 4 — READ-ONLY, computed on read, never stored. The night's restlessness from the
   * source's per-epoch movement series (`restlessnessFromMovement`, `health/sleep-recording.ts`):
   * minutes moving and minutes measured inside the sleep window. Absent on every row whose source
   * sent no usable series; such a night has no restlessness term.
   */
  restlessMin?: number
  movementMeasuredMin?: number
  /**
   * #3075 stage 5 — READ-ONLY, from the source, never stored by us. True when the source says its own
   * recording of the night is incomplete (the device's battery ran low, the recording was cut). The
   * night reads as partial through `isPartialNight`, exactly as the owner's mark does. Absent or false: complete.
   */
  recordingIncomplete?: boolean
  /**
   * #3075 stage 5 — READ-ONLY, from the source. The label of the source's own algorithm that produced
   * the night. Normals are keyed by (source, this), so a source that changes its algorithm restarts
   * its normals (`per-device-normal.ts`). Absent when the source does not say.
   */
  sourceAlgorithmVersion?: string
}
