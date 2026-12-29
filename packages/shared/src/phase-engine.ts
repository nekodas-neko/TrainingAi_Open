import { formatInTimeZone } from 'date-fns-tz'
import type { ProgramPhase, ExerciseRole } from '@trainingai/shared/types/program'

function addDays(dateStr: string, n: number): string {
  const d = new Date(dateStr + 'T12:00:00Z')
  d.setUTCDate(d.getUTCDate() + n)
  return formatInTimeZone(d, 'UTC', 'yyyy-MM-dd')
}

export interface PhaseResult {
  phase: ProgramPhase
  cycleInPhase: number
  totalPhaseCycles: number
  completedCycles: number
  totalProgramCycles: number
  blockComplete: boolean
  approxWeeksRemaining(avgSessionsPerWeek: number): number
}

export function getCurrentPhase(
  phases: ProgramPhase[],
  sessionsPerCycle: number,
  sessionsLoggedSinceStart: number,
): PhaseResult {
  if (!phases.length) throw new Error('phases must not be empty')
  if (sessionsPerCycle < 1) throw new Error('sessionsPerCycle must be >= 1')

  const completedCycles = Math.floor(sessionsLoggedSinceStart / sessionsPerCycle)
  const totalProgramCycles = phases.reduce((s, p) => s + p.durationCycles, 0)

  if (completedCycles >= totalProgramCycles) {
    const lastPhase = phases[phases.length - 1]
    return {
      phase: lastPhase,
      cycleInPhase: lastPhase.durationCycles,
      totalPhaseCycles: lastPhase.durationCycles,
      completedCycles,
      totalProgramCycles,
      blockComplete: true,
      approxWeeksRemaining: () => 0,
    }
  }

  let accumulated = 0
  for (const phase of phases) {
    if (completedCycles < accumulated + phase.durationCycles) {
      const cycleInPhase = completedCycles - accumulated + 1
      return {
        phase,
        cycleInPhase,
        totalPhaseCycles: phase.durationCycles,
        completedCycles,
        totalProgramCycles,
        blockComplete: false,
        approxWeeksRemaining(avgSessionsPerWeek: number) {
          if (avgSessionsPerWeek <= 0) return 0
          const phaseCyclesLeft = phase.durationCycles - cycleInPhase + 1
          return Math.ceil((phaseCyclesLeft * sessionsPerCycle) / avgSessionsPerWeek)
        },
      }
    }
    accumulated += phase.durationCycles
  }

  throw new Error('Phase calculation error: fell through all phases')
}

export interface AutomaticPhaseStatus {
  phase: ProgramPhase
  cycleInPhase: number
  totalPhaseCycles: number
  completedCycles: number
  totalProgramCycles: number
  sessionsPerCycle: number
  sessionsInCurrentCycle: number
  blockComplete: boolean
  approxWeeksRemaining: number | null
  isDeloadActive: boolean
  isBaseline: boolean
}

/**
 * #5196: what an automatic program trains on between blocks: ordinary sessions, never the deload, testing or
 * peak phase it may have just finished. The last phase stands only if it is an ordinary or accessory one (the
 * built-in sets end in their open-ended Accessory phase); otherwise the first such phase. A phase of no
 * length counts too. `phases` are in position order.
 */
function betweenBlocksPhase(phases: ProgramPhase[]): ProgramPhase {
  const ordinary = (p: ProgramPhase) => p.phaseType === 'normal' || p.phaseType === 'accessory'
  const last = phases[phases.length - 1]
  if (ordinary(last)) return last
  return phases.find(ordinary) ?? phases.find(p => p.phaseType !== 'deload') ?? last
}

// Builds the PhaseStatus shape shared by workout-data's per-session-summary loop
// and its per-session-detail branch (previously duplicated inline in both places —
// also reused by the daily digest for "today's trained session type").
export function buildAutomaticPhaseStatus(
  phases: ProgramPhase[],
  sessionsLoggedSinceStart: number,
  program: { earlyDeloadWeekStart?: string },
  todayStr: string,
  sessionPerWeek: number,
): AutomaticPhaseStatus {
  const result = getCurrentPhase(phases, 1, sessionsLoggedSinceStart)
  const phase = result.blockComplete ? betweenBlocksPhase(phases) : result.phase
  return {
    phase,
    cycleInPhase: result.blockComplete ? phase.durationCycles : result.cycleInPhase,
    totalPhaseCycles: result.blockComplete ? phase.durationCycles : result.totalPhaseCycles,
    completedCycles: result.completedCycles,
    totalProgramCycles: result.totalProgramCycles,
    sessionsPerCycle: 1,
    sessionsInCurrentCycle: 0,
    blockComplete: result.blockComplete,
    approxWeeksRemaining: sessionPerWeek > 0 ? result.approxWeeksRemaining(sessionPerWeek) : null,
    isDeloadActive: isDeloadActive(phase, program, todayStr),
    isBaseline: phase.phaseType === 'baseline',
  }
}

export function isDeloadActive(
  phase: ProgramPhase,
  program: { earlyDeloadWeekStart?: string },
  today: string,
): boolean {
  if (phase.phaseType === 'deload') return true
  return isEarlyDeloadWeek(program, today)
}

/**
 * Whether a confirmed early-deload week can change anything on a program of this kind (#4114).
 * An automatic program lightens through its phase status and an AI-planned one through its plan; a
 * manual program has no deload mechanism, so the session screen has never lightened it. The Coach
 * and `confirmEarlyDeload` ask this before they start a week, so neither confirms one that changes nothing.
 */
export function earlyDeloadApplies(phaseMode: 'manual' | 'automatic' | 'ai_dynamic' | string | null | undefined): boolean {
  return phaseMode === 'automatic' || phaseMode === 'ai_dynamic'
}

/** What a person is told when they ask for an early deload week on a program run by hand. */
export const EARLY_DELOAD_MANUAL_REFUSAL =
  'An early deload week applies to automatic and AI-planned programs. On a program you run by hand, lighten the session yourself, or switch the program\'s mode.'

/** Thrown by `confirmEarlyDeload` for a manual program: nothing was written. */
export class EarlyDeloadNotAvailableError extends Error {
  constructor() {
    super(EARLY_DELOAD_MANUAL_REFUSAL)
    this.name = 'EarlyDeloadNotAvailableError'
  }
}

/** How long a confirmed early deload runs. The two readers below both take it from here. */
const EARLY_DELOAD_WEEK_LENGTH_DAYS = 7

// The confirmed early-deload window on its own, with no phase to consult. ai_dynamic programs have
// no ProgramPhase rows at all, so `isDeloadActive` above cannot answer for them — and until Q-175
// that meant a confirmed deload *week* never reached the AI prescription and the user trained at
// full intensity for seven days believing they had backed off.
export function isEarlyDeloadWeek(
  program: { earlyDeloadWeekStart?: string },
  today: string,
): boolean {
  if (!program.earlyDeloadWeekStart) return false
  const end = addDays(program.earlyDeloadWeekStart, EARLY_DELOAD_WEEK_LENGTH_DAYS)
  return today >= program.earlyDeloadWeekStart && today < end
}

/**
 * The same window as a list of days, for a caller that needs the whole span rather than a verdict
 * about one day — the collection replay, which walks history and cannot ask day by day.
 *
 * Deliberately not built on `isEarlyDeloadWeek`: that answers a membership question in O(1) and is
 * called per session in hot paths, so turning it into an array scan to share one implementation
 * would be the wrong trade. Sharing the LENGTH is what keeps the two from drifting.
 */
export function earlyDeloadWeekDays(program: { earlyDeloadWeekStart?: string }): string[] {
  const start = program.earlyDeloadWeekStart
  if (!start) return []
  return Array.from({ length: EARLY_DELOAD_WEEK_LENGTH_DAYS }, (_, i) => addDays(start, i))
}

// The phase whose styles should be prescribed. During a confirmed early-deload window
// (`isDeloadActive` true but the natural phase isn't itself a deload phase), swap in the program's
// deload phase so the prescribed load is genuinely reduced — a real deload phase already resolves
// its own lighter style. Falls back to the natural phase when the program has no deload phase
// (no reduction possible). W5 §4.1 — early deload previously only suppressed PRs + showed a banner.
export function deloadAwareStylePhase(
  currentPhase: ProgramPhase | null,
  allPhases: ProgramPhase[],
  isDeloadActive: boolean,
): ProgramPhase | null {
  if (isDeloadActive && currentPhase && currentPhase.phaseType !== 'deload') {
    return allPhases.find(p => p.phaseType === 'deload') ?? currentPhase
  }
  return currentPhase
}

export function resolveStyleForExercise(
  phase: ProgramPhase,
  phases: ProgramPhase[],
  exercise: { exerciseRole: ExerciseRole; styleId?: string },
): string | 'own' | null {
  // Accessory exercises use the Accessory phase's primary style. BF-15: when that phase has no style
  // (the editor offers a blank one), 'own' used to keep the exercise's own style, which can itself be
  // null, leaving it with no prescribed percentages at all. It falls back to this phase's lighter
  // style instead; the exercise's own style is kept only when it has one.
  if (exercise.exerciseRole === 'accessory') {
    const accessoryPhase = phases.find(p => p.phaseType === 'accessory')
    if (accessoryPhase?.primaryStyleId) return accessoryPhase.primaryStyleId
    if (exercise.styleId) return 'own'
    return phase.secondaryStyleId ?? phase.primaryStyleId ?? null
  }
  if (exercise.exerciseRole === 'primary') return phase.primaryStyleId ?? null
  // 'secondary'
  if (phase.phaseType === 'peak') {
    const precedingNonPeak = [...phases]
      .filter(p => p.position < phase.position && p.phaseType !== 'peak' && p.phaseType !== 'deload')
      .sort((a, b) => b.position - a.position)[0]
    if (precedingNonPeak?.secondaryStyleId) return precedingNonPeak.secondaryStyleId
    return phase.primaryStyleId ?? null
  }
  return phase.secondaryStyleId ?? phase.primaryStyleId ?? null
}
