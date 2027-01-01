export interface MuscleAssignment {
  muscle: string
  role: 'main' | 'secondary'
}

export type ExerciseType = 'weighted' | 'bodyweight'

export interface ExerciseLibraryEntry {
  id: string
  name: string
  muscles: MuscleAssignment[]
  equipment: string[]
  instructions?: string
  createdBy?: string
  exerciseType: ExerciseType
  /** Set when a data migration merged this catalogue entry into another (Q-26) — the row is kept
   *  for FK validity, but a picker must not offer it for a new selection. */
  mergedInto?: string
}

export type ExerciseRole = 'primary' | 'secondary' | 'accessory'

export type ProgramPhaseType = 'normal' | 'peak' | 'deload' | 'accessory' | 'testing' | 'baseline'

export interface ProgramPhase {
  id: string
  phaseSetId: string
  position: number
  name: string
  durationCycles: number
  phaseType: ProgramPhaseType
  primaryStyleId?: string
  secondaryStyleId?: string
  primaryStyleName?: string
}

export interface PhaseSet {
  id: string
  name: string
  isDefault: boolean
  ownerProgramId?: string
  templateBaseName?: string
}

export interface PhaseSetWithPhases extends PhaseSet {
  phases: ProgramPhase[]
}

export interface SessionExercise {
  id: string
  sessionId: string
  exerciseName: string
  styleId?: string
  muscleGroups: string[]
  position: number
  exerciseRole: ExerciseRole
  // Exercises sharing a non-null group value within a session alternate as a
  // superset (v1: pairs/groups must be contiguous by position, no shared-rest field).
  supersetGroup?: number | null
}

export interface ProgramSession {
  id: string
  programId: string
  name: string
  position: number
  icon?: string
  timeBudgetMinutes: number
  exercises: SessionExercise[]
}

export interface ScheduleDay {
  dayOfWeek: number
  sessionId?: string
}

export interface Schedule {
  id: string
  programId: string
  type: 'rotation' | 'weekly'
  restAfterN?: number
  days?: ScheduleDay[]
  reminderEnabled?: boolean
  reminderTime?: string | null  // "HH:MM" or null
}

export interface NextSessionRecommendation {
  isRestDay: boolean
  session?: ProgramSession
  /**
   * The active program this recommendation was derived from (RV-82).
   *
   * `getNextSession` already fetches it — `getActiveProgram` is a fixed 5-query composite, and it
   * runs inside `getNextSession`'s own `Promise.all`. Two routes then asked for it a second time in
   * the same request, so `programs`, `program_sessions`, `schedules`, `schedule_days` and
   * `session_exercises` each ran twice per call. Handing back the copy already in hand is free;
   * passing a pre-fetched program IN would instead serialise two calls that currently run together.
   *
   * **⚠ Server-internal. `/api/next-session` serialises this whole object with
   * `NextResponse.json(recommendation)`, so it deletes this field first** — otherwise the home
   * card's most-fetched response grows by the entire program, every session and exercise of it.
   * A route that returns the recommendation wholesale must strip it; one that picks named fields
   * (`session-explain/insight`, the AI chat tool) needs no change.
   */
  program?: Program
  /**
   * #5196, automatic programs only and server-internal like `program`: the session whose phase stands for the
   * whole program (`readProgramPhaseNow`). It is `session`, except on a rest day or once today's workout is
   * done, when it is the one the rotation puts next.
   */
  upNextSessionId?: string
  /**
   * Server-internal, beside `upNextSessionId`: the session up next has a workout from today that is still
   * unfinished, started at this moment. The program's phase is counted without it (#5196).
   */
  upNextOpenSince?: Date
  // Per-exercise-name muscle assignments (main vs secondary) for `session`'s exercises —
  // populated so the sore-muscle check-in can predict computePerExerciseDeload's whole-session
  // escalation client-side (Q-115-followup) without re-deriving it from the flat
  // SessionExercise.muscleGroups list, which carries no role information.
  muscleAssignmentsByExercise?: Record<string, MuscleAssignment[]>
  // Minutes of work for `session`, for the card's "~N min" (#2362): the prescription's own
  // estimate when one drives the session, else `estimateProgramSessionMin`. null = nothing to price.
  estimatedDurationMin?: number | null
  reason: string
  reminderEnabled?: boolean
  reminderTime?: string | null
  // ai_dynamic only — undefined for weekly/rotation programs
  deloadOrRestRecommended?: boolean
  deloadStrength?: 'soft' | 'recommended' | 'strong'
  consecutiveTrainingDays?: number
  consecutiveRestDays?: number
  streakWarning?: boolean
  streakBroken?: boolean
  temperatureAlert?: boolean
  /**
   * #3718: which of the AI prescription rule's rest signals the daily check saw today — readiness
   * under the prompt's rest cut, sleep and HRV trends both poor, a low blood-oxygen trend. Absent
   * when none fired (and on a response from before the field existed).
   */
  restSignals?: Array<'readinessVeryLow' | 'sleepAndHrvLow' | 'spo2Low'>
  // Extended ai_dynamic scoring fields
  weightedComponents?: {
    recovery: { score: number; weight: number }
    balance: { score: number; weight: number }
    freshness: { score: number; weight: number }
  }
  scoredSessions?: Array<{
    session: ProgramSession
    overallScore: number
    recoveryScore: number
    balanceScore: number
    freshnessScore: number
  }>
  hrvWarning?: boolean
  // Signal data for the "Why this?" explain page
  signals?: {
    muscleRecovery: Array<{ muscle: string; pct: number; hoursAgo: number }>
    /** The app's OWN ble-derived composite (`oura_daily_derived.readiness_score`), not Oura's.
     *  The name is historical and pre-dates the 2026-07-07 re-key; it is what taught three
     *  separate call sites to render this value as "Oura readiness" (BF-178). Call it
     *  "Readiness", matching Home. */
    ouraReadiness: number | null
    /** The model version that scored `ouraReadiness`, so the explain page grades it on its own
     *  scale (#3824). Absent on a response from before the field existed. */
    ouraReadinessModelVersion?: string | null
    sleepTrend: number | null
    hrvTrend: number | null
    energyLevel: string | null
    soreMuscles: string[]
    /**
     * LB-118: which of `soreMuscles` were the app's SUGGESTED ticks rather than the lifter's own,
     * from the same check-in the recommendation was computed from. `null` means provenance was not
     * recorded (a check-in from before it existed), which the page must say, not read as "none".
     * Optional so a stored payload from before this shipped still parses.
     */
    suggestedSoreMuscles?: string[] | null
    // Raw temperature-deviation numbers behind `temperatureAlert` (Q-105) — Oura only exposes a
    // deviation from the ring's own baseline, never an absolute value, so this is a °C delta
    // against temperatureAlertThresholdC, not two literal temperatures. The threshold is sent
    // over the wire (rather than imported client-side from TEMP_ALERT_THRESHOLD_C in
    // ai-dynamic.ts) so the UI never needs to import that server-only module, which pulls in the
    // daytime-stress dHRV inference chain.
    temperatureDeviation: number | null
    temperatureBaselineDays: number | null
    temperatureAlertThresholdC: number
    /**
     * TN-18: whether the temperature deviation above was trusted at all. False means the alert was
     * SUSPENDED because the baseline is not centred — without this the explain page would show a
     * deviation over the threshold beside no alert and read as a bug rather than a suspension.
     * Optional so a stored payload from before this shipped still parses.
     */
    temperatureTrusted?: boolean
  }
}

export interface Program {
  id: string
  userId: string
  name: string
  isActive: boolean
  sessions: ProgramSession[]
  schedule?: Schedule
  createdAt: Date
  updatedAt: Date
  phaseMode: 'manual' | 'automatic' | 'ai_dynamic'
  phaseSetId?: string
  startedAt?: string
  sessionsPerCycle?: number
  earlyDeloadWeekStart?: string
  totalWeeks?: number
  /** #5365: training weeks in one block of an AI-planned program. Absent is automatic; null saves that. */
  blockWeeks?: number | null
  trainingGoal: string
  autoApplyPrescriptions: boolean
}
