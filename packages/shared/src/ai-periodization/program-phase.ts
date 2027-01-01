import { phaseLongLabel } from './status-labels'
import { blockPhaseWeeks } from './block-length'
import { isBusyError } from '@trainingai/shared/errors'
import { toAestDay, weekStartForDay, shiftDateStr, dateStrMidnightInTz } from '@trainingai/shared/date-utils'
import { DELOAD_FLOOR, type ProgramDeloadCheck } from '@trainingai/shared/ai-periodization/phase-guards'
import { servePrescriptionState, holdPrescriptionUnderWay, type ServedPrescriptionState } from '@trainingai/shared/ai-periodization/prescription-expiry'
import type { WorkoutRepository } from '@/lib/data/repository'
import { isSessionUnderWay } from '@trainingai/shared/ai-periodization/session-under-way'
import type {
  AiPrescription, PendingTransition, PeriodizationPhase, SessionPeriodization,
} from '@trainingai/shared/types/ai-periodization'
import type { ProgramPhase } from '@trainingai/shared/types/program'

// One phase for the whole program (#3766, the rule the owner signed on 15 Nov).
//
// The program holds the phase and every session type follows it. There is no program-level table:
// all of the program's `session_periodization` rows carry the same `phase` and `phase_started_at`,
// and a move writes every row in one statement. Time in a phase is counted in TRAINING WEEKS: a
// local Monday-to-Sunday week with at least one completed session of the program. `sessions_in_phase`
// keeps its per-type session count, which stays true because every row shares the phase start.

/** The caps, in training weeks. The same numbers the per-type caps used in sessions; the deload
 *  drops from 2 sessions of one type to 1 week of everything. */
export const PROGRAM_PHASE_CAP_WEEKS: Record<Exclude<PeriodizationPhase, 'baseline'>, number> = {
  accumulation: 6,
  intensification: 5,
  realisation: 2,
  deload: 1,
}

/** A phase's window in training weeks, by AI phase. A missing key means "no window from a phase set". */
export type PhaseWindows = Partial<Record<Exclude<PeriodizationPhase, 'baseline'>, number>>

/**
 * #3901: the windows an `ai_dynamic` program reads from its phase set (`program_phases` through
 * `programs.phase_set_id`), in training weeks.
 *
 * THE CONVERSION, written once: a phase's `duration_cycles` is a count of cycles, and one cycle is
 * `sessionsPerCycle` sessions. A program trains each of its session types about once a training week, so
 * it does `typeCount` sessions a week, and
 *
 *     weeks = max(1, ceil(durationCycles × sessionsPerCycle / typeCount))
 *
 * where `typeCount` is the number of the program's session types. With 5 per cycle and 5 types one cycle
 * is one week, so `duration_cycles` IS the window in weeks (4/3/2/1 cycles = 4/3/2/1 weeks, the owner's
 * "4 weeks build, 3 intensify, 2 peak, 1 deload", and the numbers #3766 sized the caps at). 10 per cycle
 * with 5 types is 2 weeks a cycle; 3 per cycle with 5 types is 0.6 of a week, so n cycles are
 * `ceil(0.6 × n)` weeks. With no shape known (no `sessionsPerCycle`, or no session types) a cycle is a
 * week, as before.
 *
 * Which row is which AI phase is decided by `phase_type` and order, never by the name a person gave it:
 *  - the first `normal` phase (by position) is accumulation, the second `normal` is intensification;
 *  - `peak` is realisation, `deload` is deload;
 *  - `baseline`, `testing`, `accessory` and any further `normal` phase have no AI counterpart;
 *  - a phase of 0 cycles is not a window (the built-in sets keep a 0-cycle accessory row), and the
 *    first row of a kind wins when a set repeats one.
 * A phase the set does not carry is simply absent: the caller falls back to `PROGRAM_PHASE_CAP_WEEKS`.
 */
export function phaseWindowsFromSet(
  phases: ReadonlyArray<Pick<ProgramPhase, 'position' | 'durationCycles' | 'phaseType'>>,
  shape?: ProgramCycleShape | null,
): PhaseWindows {
  const windows: PhaseWindows = {}
  const perCycle = shape?.sessionsPerCycle
  const types = shape?.sessions?.length ?? 0
  const sessionsPerWeekFactor = perCycle != null && Number.isFinite(perCycle) && perCycle >= 1 && types >= 1 ? perCycle / types : 1
  let normals = 0
  for (const p of [...phases].sort((a, b) => a.position - b.position)) {
    if (!Number.isFinite(p.durationCycles) || p.durationCycles < 1) continue
    const weeks = Math.max(1, Math.ceil(Math.floor(p.durationCycles) * sessionsPerWeekFactor - 1e-9))
    if (p.phaseType === 'normal') {
      normals++
      if (normals === 1) windows.accumulation ??= weeks
      else if (normals === 2) windows.intensification ??= weeks
    } else if (p.phaseType === 'peak') windows.realisation ??= weeks
    else if (p.phaseType === 'deload') windows.deload ??= weeks
  }
  return windows
}

/** What the cycle → week conversion reads of a program: its sessions per cycle and its session types. A `Program` fits. */
export interface ProgramCycleShape {
  sessionsPerCycle?: number | null
  sessions?: ReadonlyArray<unknown>
  /** #5365: the block length the person chose, in training weeks. */
  blockWeeks?: number | null
}

/** The window of one phase: the phase set's when it carries one, else the built-in cap. */
export function phaseWindowWeeks(phase: Exclude<PeriodizationPhase, 'baseline'>, windows?: PhaseWindows | null): number {
  return windows?.[phase] ?? PROGRAM_PHASE_CAP_WEEKS[phase]
}

/**
 * #4258: the windows the program is HELD to now. The phase it is in keeps `capWeeks`, which a scheduled
 * short block (the switch-over's 3-week accumulation) overrides; the others keep their set's windows
 * (`effectivePhaseWindows`). The prompt's floors and the rationale's floor are both read from this, so a
 * floor is never above the week the program's own cap forces the move, and the two cannot differ.
 */
export function heldPhaseWindows(view: Pick<ProgramPhaseView, 'windows' | 'phase' | 'capWeeks'>): Record<Exclude<PeriodizationPhase, 'baseline'>, number> {
  const windows = effectivePhaseWindows(view)
  if (view.phase == null || view.phase === 'baseline' || view.capWeeks == null) return windows
  return { ...windows, [view.phase]: view.capWeeks }
}

/**
 * Every phase's window from the phase set (or the built-in cap where the set has none). The prompt's
 * eligibility floors are clamped to these (#3901), so a floor is never above the window it sits in.
 * A scheduled short block (the switch-over's) is deliberately not read here: it is a one-off the floors
 * were never written for, and leaving it out keeps the prompt as it was for a program with no phase set.
 */
export function effectivePhaseWindows(view: Pick<ProgramPhaseView, 'windows'>): Record<Exclude<PeriodizationPhase, 'baseline'>, number> {
  return {
    accumulation: phaseWindowWeeks('accumulation', view.windows),
    intensification: phaseWindowWeeks('intensification', view.windows),
    realisation: phaseWindowWeeks('realisation', view.windows),
    deload: phaseWindowWeeks('deload', view.windows),
  }
}

/** The order a program moves through. Deload closes the cycle back to accumulation. */
export const NEXT_PROGRAM_PHASE: Record<PeriodizationPhase, PeriodizationPhase> = {
  baseline: 'accumulation',
  accumulation: 'intensification',
  intensification: 'realisation',
  realisation: 'deload',
  deload: 'accumulation',
}

/** The switch-over's first accumulation block, shortened to 3 weeks (signed with the rule). */
export const SWITCH_OVER_BLOCK_WEEKS = 3

/** The switch-over never starts before this local Monday (the first one after the sign-off). */
export const PROGRAM_PHASE_SWITCH_EARLIEST = '2026-11-16'

/** Phase actions that mean "stay, for a recovery reason". Any one of them in the current week's vote
 *  holds the program where it is. A session swap is not one: it asks to train a different session
 *  today because some of this one's muscles are sore or injured, says nothing about the program's
 *  phase, and so counts in the vote without agreeing.
 *
 *  #3718: `rest_day_recommended` is a legacy stored answer here: a row written before the model lost
 *  the ability to answer rest still counts in the vote, and no new one is written. The daily check
 *  (`decideDailyRest`) does not vote; the recovery vote keeps `deload_recommended`. */
const RECOVERY_ACTIONS = new Set(['deload_recommended', 'rest_day_recommended'])

export type PhaseRow = Pick<
  SessionPeriodization,
  'programSessionId' | 'phase' | 'phaseStartedAt' | 'sessionsInPhase' | 'baselineComplete' | 'pendingTransition'
>

/** One completed session of the program (completed, not deleted, with logged sets). */
export interface ProgramCompletion {
  programSessionId: string
  completedAt: Date
  /** The phase of the plan the app said it trained (`workout_sessions.plan_phase`, #4119). Absent or null: the
   *  app did not say, so only the completion time decides. */
  planPhase?: PeriodizationPhase | null
}

/**
 * The one rule for which phase a workout counts toward, over what a completion carries (the SQL form is
 * `sessionCountsInPhaseSql` in `slices/periodization.ts`, see the canonical definition above
 * `reconcileSessionsInPhase`): completed at or after the phase began, and, when the app said which phase's
 * plan it trained, that phase is this one. It never looks at when the workout started.
 */
export function workoutCountsInPhase(c: ProgramCompletion, phase: PeriodizationPhase, phaseStartedAt: Date): boolean {
  return c.completedAt.getTime() >= phaseStartedAt.getTime() && (c.planPhase == null || c.planPhase === phase)
}

/** One session type's model answer, as it votes. */
export interface PhaseVote {
  programSessionId: string
  phase: string
  phaseAction: string
}

/** One recorded model answer (`prescription_shadow`), with when it was given. */
export interface PhaseAnswer extends PhaseVote {
  createdAt: Date
}

/** The local Monday ("YYYY-MM-DD") of the training week an instant falls in. */
export function trainingWeekOf(at: Date, tz: string): string {
  return weekStartForDay(toAestDay(at, tz))
}

/** The local midnight that starts the training week an instant falls in. */
export function trainingWeekStartOf(at: Date, tz: string): Date {
  return dateStrMidnightInTz(trainingWeekOf(at, tz), tz)
}

/** A session type still measuring its baseline has not joined the program's phase yet. */
function isPhased(r: PhaseRow): boolean {
  return r.baselineComplete && r.phase !== 'baseline'
}

function phasedRows<T extends PhaseRow>(rows: T[]): T[] {
  return rows.filter(isPhased)
}

/** Every phased row on one phase and one start. A program with no phased row is aligned. */
export function isProgramAligned(rows: PhaseRow[]): boolean {
  const phased = phasedRows(rows)
  if (phased.length === 0) return true
  const [first] = phased
  return phased.every(r => r.phase === first.phase && r.phaseStartedAt.getTime() === first.phaseStartedAt.getTime())
}

/** The program is on one phase for good: it has made its switch-over, or it already shared one
 *  phase when the rule shipped. Such a program never runs the switch-over again. */
export function isProgramSwitched(rows: PhaseRow[]): boolean {
  return phasedRows(rows).some(r => r.pendingTransition?.programPhase === true)
}

export interface ProgramPhaseView {
  aligned: boolean
  phase: PeriodizationPhase | null
  phaseStartedAt: Date | null
  /** Training weeks in the phase before the current local week. The cap compares against this, so
   *  the move is offered at the first session of the week after the cap, never mid-week. */
  trainingWeeksDone: number
  /** `trainingWeeksDone + 1`: the week the program is in now. */
  weekNumber: number
  capWeeks: number | null
  /** #3901: the windows the program's phase set gave (empty or absent: the built-in caps). `capWeeks` is
   *  already read through them; the prompt's floors and the plan-progress reader use them too. */
  windows?: PhaseWindows
  /** Session types with a completed session in the current local week, since the phase began. */
  trainedThisWeek: Set<string>
  /** Each of those types' latest completed session this week. */
  lastTrainedThisWeek: Map<string, Date>
  /** The current local week's Monday. */
  currentWeek: string
  /** #4249: the Monday of the phase's first counted week. The week the phase began in counts only when
   *  no earlier session fell in it; otherwise the count starts the Monday after. Null with no phase.
   *  Plan adherence starts its weeks here, so the timeline and the adherence rows agree. */
  firstCountedWeek: string | null
}

export function programPhaseView(
  rows: PhaseRow[],
  completions: ProgramCompletion[],
  tz: string,
  now: Date = new Date(),
  windows?: PhaseWindows | null,
): ProgramPhaseView {
  const currentWeek = trainingWeekOf(now, tz)
  const phased = phasedRows(rows)
  const aligned = isProgramAligned(rows)
  if (!aligned || phased.length === 0) {
    return {
      aligned, phase: null, phaseStartedAt: null, trainingWeeksDone: 0, weekNumber: 1, capWeeks: null,
      trainedThisWeek: new Set(), lastTrainedThisWeek: new Map(), currentWeek, firstCountedWeek: null,
    }
  }
  const { phase, phaseStartedAt, pendingTransition } = phased[0]
  const startWeek = trainingWeekOf(phaseStartedAt, tz)
  let startWeekBegunBefore = false
  const weeks = new Set<string>()
  const lastTrainedThisWeek = new Map<string, Date>()
  for (const c of completions) {
    const week = trainingWeekOf(c.completedAt, tz)
    if (!workoutCountsInPhase(c, phase, phaseStartedAt)) {
      if (week === startWeek) startWeekBegunBefore = true
      continue
    }
    weeks.add(week)
    const last = lastTrainedThisWeek.get(c.programSessionId)
    if (week === currentWeek && (last == null || c.completedAt > last)) lastTrainedThisWeek.set(c.programSessionId, c.completedAt)
  }
  // The week a move lands in is a week OF the new phase only when none of its sessions came before
  // the move, so every session of a counted week is in the phase ("All sessions that week are
  // deloads"). A move on a Thursday after a Monday session starts the count at the next Monday; the
  // switch-over, which starts at a Monday's midnight, counts its first week.
  if (startWeekBegunBefore) weeks.delete(startWeek)
  const trainingWeeksDone = [...weeks].filter(w => w < currentWeek).length
  return {
    aligned,
    phase,
    phaseStartedAt,
    trainingWeeksDone,
    weekNumber: trainingWeeksDone + 1,
    capWeeks: programPhaseCapWeeks(phase, pendingTransition, windows),
    windows: windows ?? {},
    trainedThisWeek: new Set(lastTrainedThisWeek.keys()),
    lastTrainedThisWeek,
    currentWeek,
    firstCountedWeek: startWeekBegunBefore ? shiftDateStr(startWeek, 7) : startWeek,
  }
}

/** The cap for the phase the program is in. A scheduled move (the switch-over's short first block)
 *  overrides the window for that one block, whatever its source; any move clears it. Otherwise the
 *  phase set's window (#3901) or, with none for this phase, the built-in cap. */
export function programPhaseCapWeeks(phase: PeriodizationPhase, pending: PendingTransition | null, windows?: PhaseWindows | null): number | null {
  if (phase === 'baseline') return null
  if (pending?.afterTrainingWeeks != null && pending.newPhase === NEXT_PROGRAM_PHASE[phase]) return pending.afterTrainingWeeks
  return phaseWindowWeeks(phase, windows)
}

/** #3876 (owner, 19 Nov): an aligned program's deload has reached its cap, so it ends by itself at
 *  the next plan, with no tap, like a type's own deload while the program waits. */
export function programDeloadFinished(view: ProgramPhaseView): boolean {
  return view.aligned && view.phase === 'deload' && view.phaseStartedAt != null
    && view.capWeeks != null && view.trainingWeeksDone >= view.capWeeks
}

/**
 * At the cap, a plain "stay" becomes the program's move to the next phase. Recovery actions are
 * left alone, as the per-type ceilings did. The loads stay the current phase's, so (as with the old
 * ceilings) `canAutoApplyTransition` refuses to apply it without a tap. On the AI plan (#3900) the
 * loads are clamped in the next phase instead (`guardMoveTarget`) and the move applies by itself.
 */
export function applyProgramPhaseCap(prescription: AiPrescription, view: ProgramPhaseView): AiPrescription {
  const { phase, capWeeks, trainingWeeksDone } = view
  if (!view.aligned || phase == null || capWeeks == null || trainingWeeksDone < capWeeks || prescription.phaseAction !== 'stay') {
    return prescription
  }
  const next = NEXT_PROGRAM_PHASE[phase]
  const done = `${trainingWeeksDone} training week${trainingWeeksDone === 1 ? '' : 's'}`
  const why = phase === 'deload'
    ? `The program has done ${done} of deload — recovery is done. Start a fresh Build block, or build a new program to keep adapting.`
    : `The program has done ${done} of ${phaseLongLabel(phase)} (cap ${capWeeks}) — time to move the program to ${phaseLongLabel(next)}.`
  return {
    ...prescription,
    phase: next,
    phaseAction: 'transition_recommended',
    reasoning: `${why} ${prescription.reasoning}`.trim(),
  }
}

/**
 * #3900: the move the phase guards will impose on this plan after the model has answered, worked out
 * BEFORE the loads are clamped, so on the AI plan they can be clamped in the phase the program is
 * moving to. It is the composition generation applies afterwards, `withProgramMove(applyProgramPhaseCap
 * (plan, view), programMove, currentPhase)`: the window cap first (a plain stay at the cap becomes the
 * move to the next phase), then the other session types' agreement (`programMoveTarget`). Null when
 * neither fires, when the program is not aligned (a waiting program's moves are one type's and wait
 * for a tap), or when this session type is not on the program's phase.
 */
export function guardMoveTarget(
  view: ProgramPhaseView,
  programMove: PeriodizationPhase | null,
  currentPhase: PeriodizationPhase,
  phaseAction: string,
): PeriodizationPhase | null {
  if (!view.aligned || view.phase == null || view.phase !== currentPhase || phaseAction !== 'stay') return null
  if (view.capWeeks != null && view.trainingWeeksDone >= view.capWeeks) return NEXT_PROGRAM_PHASE[view.phase]
  if (programMove != null && programMove !== currentPhase) return programMove
  return null
}

/**
 * The early trigger: the program moves before a cap when the model recommends the same move for at
 * least half of the distinct session types in the vote, and none of them recommends staying for a
 * recovery reason. One type alone never moves the program. A vote counts only when its phase is the
 * next one in `NEXT_PROGRAM_PHASE`; the prompt asks for that, and this is where it is enforced. `votes` holds one answer per session
 * type (an abstaining type is in the vote as `none`).
 */
export function programMoveTarget(votes: PhaseVote[], currentPhase: PeriodizationPhase): PeriodizationPhase | null {
  if (votes.some(v => RECOVERY_ACTIONS.has(v.phaseAction))) return null
  const counts = new Map<string, number>()
  // Only the NEXT phase is a legal move: a vote for any other phase (a skip, a step back) is ignored.
  const legal = NEXT_PROGRAM_PHASE[currentPhase]
  for (const v of votes) {
    if (v.phaseAction !== 'transition_recommended' || v.phase !== legal) continue
    counts.set(v.phase, (counts.get(v.phase) ?? 0) + 1)
  }
  let best: string | null = null
  for (const [target, n] of counts) {
    if (n >= 2 && n * 2 >= votes.length && (best == null || n > (counts.get(best) ?? 0))) best = target
  }
  return best as PeriodizationPhase | null
}

/**
 * The vote, as signed: "the distinct session types trained in the current week". Each votes with
 * the model's answer for the session it trained this week, which is its latest answer given before
 * that session was completed, and since the phase began. The session being planned now is not in the
 * vote until its type has trained this week; this answer is recorded and counts once it has. A
 * trained type with no recorded answer (a rules-fallback plan writes none) counts but never agrees.
 */
export function collectVotes(view: ProgramPhaseView, answers: PhaseAnswer[]): PhaseVote[] {
  const since = view.phaseStartedAt?.getTime() ?? -Infinity
  const votes: PhaseVote[] = []
  for (const [id, trainedAt] of view.lastTrainedThisWeek) {
    let answer: PhaseAnswer | null = null
    for (const a of answers) {
      const t = a.createdAt.getTime()
      if (a.programSessionId !== id || t < since || t > trainedAt.getTime()) continue
      if (answer == null || t > answer.createdAt.getTime()) answer = a
    }
    votes.push(answer
      ? { programSessionId: id, phase: answer.phase, phaseAction: answer.phaseAction }
      : { programSessionId: id, phase: view.phase ?? '', phaseAction: 'none' })
  }
  return votes
}

/** The phase, start and scheduled move a program move writes on every row. It always carries the
 *  `programPhase` mark. A scheduled short block (the switch-over's) is kept; otherwise the next move
 *  is the standard one at the standard cap. */
export function programMoveMark(phase: PeriodizationPhase, scheduled: PendingTransition | null = null): PendingTransition {
  if (scheduled?.afterTrainingWeeks != null) {
    return {
      newPhase: scheduled.newPhase, reasoning: scheduled.reasoning, urgency: scheduled.urgency,
      afterTrainingWeeks: scheduled.afterTrainingWeeks, programPhase: true,
    }
  }
  return {
    newPhase: NEXT_PROGRAM_PHASE[phase],
    reasoning: 'The program\'s next phase: at its cap, or earlier once half of a week\'s session types agree.',
    urgency: 'normal',
    programPhase: true,
  }
}

/** Where a program on one phase is: the latest move among the rows that carry the program's mark
 *  (a row that lost it, as a per-type move does, is behind). Any phased row when none carries it. */
export interface ProgramTarget {
  phase: PeriodizationPhase
  phaseStartedAt: Date
  pendingTransition: PendingTransition
}

export function programTarget(rows: PhaseRow[]): ProgramTarget | null {
  const phased = phasedRows(rows)
  if (phased.length === 0) return null
  const marked = phased.filter(r => r.pendingTransition?.programPhase === true)
  const pool = marked.length > 0 ? marked : phased
  const latest = pool.reduce((a, b) => (b.phaseStartedAt.getTime() > a.phaseStartedAt.getTime() ? b : a))
  return {
    phase: latest.phase,
    phaseStartedAt: latest.phaseStartedAt,
    pendingTransition: programMoveMark(latest.phase, latest.pendingTransition),
  }
}

/** The waiting stamp: the program is waiting for its switch-over, which starts on `day` once known
 *  (`knownAt`: when the day was first known, #3876). */
export function switchOverWait(day: string | null, knownAt: string | null = null): PendingTransition {
  return {
    newPhase: 'accumulation',
    reasoning: day
      ? `Switch-over to one phase for the program on ${day}.`
      : 'Waiting for the switch-over to one phase for the program.',
    urgency: 'normal',
    switchOverPending: true,
    ...(day != null && { switchOverOn: day }),
    ...(day != null && knownAt != null && { switchOverKnownAt: knownAt }),
  }
}

/**
 * When the switch-over's date was first known (#3876), or null while it is not. Read from the stamp;
 * a stamp written before #3876 has the date without the instant, and is read as known from the
 * Monday of the week before the date: the week whose finished deload gave it.
 */
function switchOverKnownAt(phased: PhaseRow[], tz: string): Date | null {
  const instants = phased
    .map(r => r.pendingTransition?.switchOverKnownAt)
    .filter((v): v is string => typeof v === 'string' && !Number.isNaN(Date.parse(v)))
    .map(v => new Date(v))
  if (instants.length > 0) return instants.reduce((a, b) => (b < a ? b : a))
  const stored = phased.reduce<string | null>((d, r) => laterDay(d, r.pendingTransition?.switchOverOn), null)
  return stored != null ? dateStrMidnightInTz(shiftDateStr(stored, -7), tz) : null
}

function laterDay(a: string | null | undefined, b: string | null | undefined): string | null {
  if (a == null) return b ?? null
  if (b == null) return a
  return a > b ? a : b
}

/**
 * The switch-over is for a program whose types were on their own phases when the rule shipped, and
 * runs once. The caller has already found the program unaligned and without the program's mark, so
 * it is due when it is stamped as waiting, or when any of its phased rows started before `earliest`:
 * that row is from before the rule. It does not ask that two such rows disagree. Until this code
 * ships, the per-type moves keep landing (Upper on 16 Nov, Pull on 19, Legs on 21, Lower on 25), and
 * a release late enough would leave one unmoved row and re-align the program to the latest move,
 * with no Monday start and no 3-week block. A program whose rows all started after `earliest` (two
 * baselines finishing together on a new program) is re-aligned instead.
 */
function switchOverDue(phased: PhaseRow[], tz: string, earliest: string): boolean {
  if (phased.some(r => r.pendingTransition?.switchOverPending === true)) return true
  return phased.some(r => toAestDay(r.phaseStartedAt, tz) < earliest)
}

export type SwitchOverPlan =
  /** `mark`: the program shares one phase but does not carry the mark yet (its first read). */
  | { kind: 'aligned'; mark: boolean }
  | { kind: 'realign'; target: ProgramTarget }
  /** `stamp`: the waiting stamp to write on every row, or null when they all carry it already. */
  | { kind: 'waiting'; reason: 'deload_in_progress'; stamp: PendingTransition | null }
  | { kind: 'waiting'; reason: 'before_start'; startDay: string; stamp: PendingTransition | null }
  | { kind: 'switch'; startDay: string; startsAt: Date }

/**
 * The signed switch-over for a program whose session types are still on their own phases: every type
 * starts accumulation week 1 on the Monday after the last type in a deload finishes it (the old floor:
 * `DELOAD_FLOOR` completed deload sessions), never before `earliest`, with the first block shortened
 * to `SWITCH_OVER_BLOCK_WEEKS`. Until that Monday each type keeps its own phase.
 *
 * The Monday is stored on every row (`switchOverOn`) as soon as a finished deload gives it, and read
 * back: a type that then leaves its deload (the per-type "Move to accumulation") no longer shows when
 * its deload finished, and the date must not fall back to `earliest`.
 *
 * With no Monday known and no type in a deload (no deload finished since the last one began, or the
 * release came after every type had left its deload, so no row shows the finish), the switch starts
 * on the Monday of the current week, never before `earliest`. A release on Thu 26 Nov, after Lower
 * left its deload on the 25th, starts the program on Mon 23 Nov, not backdated to 16 Nov.
 */
export function planSwitchOver(
  rows: PhaseRow[],
  completions: ProgramCompletion[],
  tz: string,
  now: Date = new Date(),
  earliest: string = PROGRAM_PHASE_SWITCH_EARLIEST,
): SwitchOverPlan {
  const phased = phasedRows(rows)
  if (isProgramAligned(rows)) return { kind: 'aligned', mark: phased.length > 0 && !isProgramSwitched(rows) }
  if (isProgramSwitched(rows) || !switchOverDue(phased, tz, earliest)) {
    return { kind: 'realign', target: programTarget(phased)! }
  }

  // #3876: once the date is known, a type that enters or restarts a deload after it neither holds the
  // switch-over nor moves the date later. Production restarted a finished deload on 18 Nov and the
  // switch, due on the 23rd, would have waited for two more sessions of it. A deload already under
  // way when the date became known still counts, as the signed rule says.
  const knownAt = switchOverKnownAt(phased, tz)
  const counting = phased.filter(r => r.phase === 'deload' && (knownAt == null || r.phaseStartedAt.getTime() < knownAt.getTime()))
  let lastFinish: Date | null = null
  for (const r of counting) {
    const done = completions
      .filter(c => c.programSessionId === r.programSessionId && workoutCountsInPhase(c, r.phase, r.phaseStartedAt))
      .map(c => c.completedAt)
      .sort((a, b) => a.getTime() - b.getTime())
    const finish = done[DELOAD_FLOOR - 1]
    if (finish && (lastFinish == null || finish > lastFinish)) lastFinish = finish
  }
  const stored = phased.reduce<string | null>((d, r) => laterDay(d, r.pendingTransition?.switchOverOn), null)
  const knownDay = laterDay(stored, lastFinish ? shiftDateStr(trainingWeekOf(lastFinish, tz), 7) : null)
  const knownAtIso = knownDay == null ? null : (knownAt ?? now).toISOString()
  const wait = switchOverWait(knownDay, knownAtIso)
  const stamp = phased.every(r => r.pendingTransition?.switchOverPending === true
    && (r.pendingTransition.switchOverOn ?? null) === knownDay
    && (knownDay == null || r.pendingTransition.switchOverKnownAt === knownAtIso))
    ? null
    : wait

  if (counting.some(r => r.sessionsInPhase < DELOAD_FLOOR)) {
    return { kind: 'waiting', reason: 'deload_in_progress', stamp }
  }
  const startDay = laterDay(knownDay ?? trainingWeekOf(now, tz), earliest)!
  if (toAestDay(now, tz) < startDay) return { kind: 'waiting', reason: 'before_start', startDay, stamp }
  return { kind: 'switch', startDay, startsAt: dateStrMidnightInTz(startDay, tz) }
}

/** What the switch-over writes on every row besides the phase and start: the short first block,
 *  and the program's mark, so it never runs again. */
export function switchOverPendingTransition(): PendingTransition {
  return {
    newPhase: 'intensification',
    reasoning: `Switch-over to one phase for the program: the first Build block runs ${SWITCH_OVER_BLOCK_WEEKS} training weeks.`,
    urgency: 'normal',
    afterTrainingWeeks: SWITCH_OVER_BLOCK_WEEKS,
    programPhase: true,
  }
}

/**
 * The phase a session type takes when its baseline completes, from the rows of the program's other
 * types: the program's phase and start when it has one (so it joins the program where it is); a
 * fresh accumulation from `now`, marked as the program's, when it is the first; and accumulation from
 * `now` while the program waits for its switch-over, which then moves it with the rest.
 */
export function joiningPhaseFor(siblings: PhaseRow[], now: Date): {
  phase: PeriodizationPhase; phaseStartedAt: Date; pendingTransition: PendingTransition | null
} {
  const phased = phasedRows(siblings)
  if (phased.length === 0) return { phase: 'accumulation', phaseStartedAt: now, pendingTransition: programMoveMark('accumulation') }
  if (isProgramAligned(phased)) {
    const [first] = phased
    return { phase: first.phase, phaseStartedAt: first.phaseStartedAt, pendingTransition: first.pendingTransition }
  }
  if (isProgramSwitched(phased)) return programTarget(phased)!
  const wait = phased.find(r => r.pendingTransition?.switchOverPending === true)?.pendingTransition ?? null
  return { phase: 'accumulation', phaseStartedAt: now, pendingTransition: wait }
}

/** A program move only writes when the program is where the caller saw it. `phase` + `phaseStartedAt`:
 *  every phased row still holds them. `'switch-over'`: the program has not switched yet. */
export type ProgramMoveExpectation = { phase: PeriodizationPhase; phaseStartedAt: Date } | 'switch-over'

export interface ProgramMoveOptions {
  /** Session types whose plans are voided even when they hold a one-day deload. */
  voidAll?: string[]
  expect?: ProgramMoveExpectation
  /** #4137: nothing is written when a workout of this session type finished after `marker` (the generation's
   *  `finishMarker`, #4113): the move was decided from signals read before that finish. */
  unlessFinishedAfter?: { programSessionId: string; marker: string | null }
  /** #4098: a repair made on a READ path. It skips (`BusyError`) when the person's lift lock is not free,
   *  instead of waiting the write's 4 s. */
  read?: boolean
}

/** Worked out from the rows read under the program's row lock, never from an earlier read: a move
 *  landing between that read and the lock is then not undone, and a waiting stamp written after the
 *  switch-over cannot overwrite the switch's mark and 3-week block. */
export type DecidePending = (lockedRows: PhaseRow[]) => PendingTransition | null
export type DecideTarget = (lockedRows: PhaseRow[]) => ProgramTarget | null

/** The program's first-read mark, when the locked rows still share one phase without it. */
export function firstReadMark(rows: PhaseRow[]): PendingTransition | null {
  const phased = phasedRows(rows)
  if (phased.length === 0 || !isProgramAligned(rows) || isProgramSwitched(rows)) return null
  return programMoveMark(phased[0].phase, phased[0].pendingTransition)
}

/** The waiting stamp, when the locked rows still wait for the switch-over and lack it. */
export function waitingStampFor(completions: ProgramCompletion[], tz: string, now: Date): DecidePending {
  return rows => {
    const plan = planSwitchOver(rows, completions, tz, now)
    return plan.kind === 'waiting' ? plan.stamp : null
  }
}

/** The re-align target, when the locked rows still call for a re-align. */
export function realignTargetFor(completions: ProgramCompletion[], tz: string, now: Date): DecideTarget {
  return rows => {
    const plan = planSwitchOver(rows, completions, tz, now)
    if (plan.kind === 'realign') return plan.target
    // Aligned but some row lacks the mark (a move in between wrote it on all): nothing to do.
    return null
  }
}

/** The repository calls the program phase needs (a subset of `WorkoutRepository`). */
export interface ProgramPhaseRepo {
  reconcileSessionsInPhase(userId: string, programId: string): Promise<void>
  listSessionPeriodizationForProgram(userId: string, programId: string): Promise<SessionPeriodization[]>
  listProgramCompletions(userId: string, programId: string, since: Date): Promise<ProgramCompletion[]>
  /** #3901: the program's phase set, scoped to the caller. Optional: a repo without it reads no windows. */
  listProgramPhases?(userId: string, programId: string): Promise<ProgramPhase[]>
  /** Resolves false when the expectation no longer held and nothing was written. */
  setProgramPhase(
    userId: string, programId: string, phase: PeriodizationPhase, startedAt: Date,
    pendingTransition: PendingTransition | null, opts?: ProgramMoveOptions,
  ): Promise<boolean | void>
  /** Under the program's row lock, writes `decide(lockedRows)` on every phased row, leaving phase,
   *  start and plans alone; writes nothing when it returns null. */
  setProgramPendingTransition(userId: string, programId: string, decide: DecidePending, mode?: { read?: boolean }): Promise<void>
  /** Under the program's row lock, puts every phased row on `decide(lockedRows)` (nothing when
   *  null); only rows that differed lose their plans. */
  realignProgramPhase(userId: string, programId: string, decide: DecideTarget, mode?: { read?: boolean }): Promise<void>
  /** `mode.read` (#4098): from a read path, the row wait is bounded and a miss skips the void. */
  voidSessionPrescription(userId: string, programSessionId: string, mode?: { read?: boolean }): Promise<void>
}

/** While a program waits for its switch-over, an unanswered per-type move offer from before the
 *  rule (Upper's overdue move, Pull's realisation) is no longer a move the program will make: the
 *  signed switch-over puts every type in accumulation instead. Only a type in a deload keeps its own
 *  way out, so its offer stays. */
export function staleTypeMoveOffer(r: Pick<SessionPeriodization, 'phase' | 'prescription' | 'prescriptionStatus'>): boolean {
  return r.phase !== 'deload' && r.prescriptionStatus === 'pending' && r.prescription?.phaseAction === 'transition_recommended'
}

/**
 * #3901: the windows of the program's phase set, or `{}` (the built-in caps) when none is attached, the
 * repo cannot read one, or the read fails. A failed read must never stop a plan or a phase read, so it
 * logs and falls back, like the other optional context reads.
 */
export async function loadPhaseWindows(
  repo: Pick<ProgramPhaseRepo, 'listProgramPhases'>, userId: string, programId: string, shape?: ProgramCycleShape | null,
): Promise<PhaseWindows> {
  // #5365: a block length the person chose comes before the phase set, which an AI program may still carry.
  const chosen = blockPhaseWeeks(shape?.blockWeeks)
  if (chosen) return chosen
  if (typeof repo.listProgramPhases !== 'function') return {}
  try {
    const phases = await repo.listProgramPhases(userId, programId)
    return Array.isArray(phases) ? phaseWindowsFromSet(phases, shape) : {}
  } catch (err) {
    console.error('[program-phase] reading the phase set failed; using the built-in windows:', err)
    return {}
  }
}

/**
 * Read the program's phase, first doing what the rows call for: marking a program that already shares
 * one phase, stamping (and dating) a program that waits for its switch-over, running the switch-over
 * when it is due, or re-aligning a program on one phase whose rows have come to disagree. Idempotent:
 * a second call finds the rows as the first left them and writes nothing.
 */
export async function syncProgramPhase(
  repo: ProgramPhaseRepo,
  userId: string,
  programId: string,
  tz: string,
  now: Date = new Date(),
  /** #4098: `read: true` from a READ path (a GET): each repair try-locks and is skipped when busy, so the read
   *  never waits the write's 4 s. A write path (the transition route, a generation) leaves it off. */
  /** #3901: `program` carries the cycle shape the phase set's windows are converted with. */
  mode: { read?: boolean; program?: ProgramCycleShape | null } = {},
): Promise<ProgramPhaseView> {
  await repo.reconcileSessionsInPhase(userId, programId)
  let rows = await repo.listSessionPeriodizationForProgram(userId, programId)
  let completions = await completionsFor(repo, userId, programId, rows, tz)
  const plan = planSwitchOver(rows, completions, tz, now)
  // #4082 review: these program writes queue behind a person's check-in or Coach apply for a bounded time
  // (`BusyError` past it, nothing written). A read must not fail for that: the sync is a repair that every
  // read retries, so a busy write is skipped and the view below is built from the rows as they are.
  const whenFree = async (write: () => Promise<unknown>) => {
    try { await write() } catch (err) { if (!isBusyError(err)) throw err }
  }
  // Every write below re-decides from the rows it locks (`DecidePending`, `DecideTarget`, the
  // switch's `expect`); this read only says which write to try.
  if (plan.kind === 'aligned' && plan.mark) {
    await whenFree(() => repo.setProgramPendingTransition(userId, programId, firstReadMark, mode))
    rows = await repo.listSessionPeriodizationForProgram(userId, programId)
  }
  if (plan.kind === 'waiting') {
    if (plan.stamp) await whenFree(() => repo.setProgramPendingTransition(userId, programId, waitingStampFor(completions, tz, now), mode))
    for (const r of phasedRows(rows).filter(staleTypeMoveOffer)) await repo.voidSessionPrescription(userId, r.programSessionId, mode)
  }
  if (plan.kind === 'realign' || plan.kind === 'switch') {
    if (plan.kind === 'realign') await whenFree(() => repo.realignProgramPhase(userId, programId, realignTargetFor(completions, tz, now), mode))
    else await whenFree(() => repo.setProgramPhase(userId, programId, 'accumulation', plan.startsAt, switchOverPendingTransition(), { expect: 'switch-over', read: mode.read }))
    await repo.reconcileSessionsInPhase(userId, programId)
    rows = await repo.listSessionPeriodizationForProgram(userId, programId)
    completions = await completionsFor(repo, userId, programId, rows, tz)
  }
  return programPhaseView(rows, completions, tz, now, await loadPhaseWindows(repo, userId, programId, mode.program))
}

/**
 * #3876: the program's side of `deloadEndDue`, for a read that serves a stored plan. Read-only: it
 * neither reconciles nor stamps, so a poll can call it (generation runs `syncProgramPhase`, which
 * does both, before it decides the exit). #4257: every phase but baseline needs it now (the cap);
 * baseline returns null without a query.
 */
export async function readProgramDeloadCheck(
  repo: Pick<ProgramPhaseRepo, 'listSessionPeriodizationForProgram' | 'listProgramCompletions' | 'listProgramPhases'>,
  userId: string,
  programId: string,
  state: { phase: string; prescription?: { programWeeksDoneAtPlan?: number | null } | null; prescriptionGeneratedAt?: Date | null } | null | undefined,
  tz: string,
  now: Date = new Date(),
  shape?: ProgramCycleShape | null,
): Promise<ProgramDeloadCheck | null> {
  // #4257: every phase with a cap needs it (a plan made before the count reached the cap is due again);
  // baseline has none, and a type with no state has nothing to check.
  if (state?.phase == null || state.phase === 'baseline') return null
  // The cap refresh (`deloadEndDue`) only ever acts on a stamped plan, so no plan, or one with no stamp,
  // cannot be due outside a deload and costs no program read (#4050). A caller that passes no plan
  // field at all (`prescription` undefined) is not asked to know it, and reads.
  if (state.prescription === null) return null
  if (state.phase !== 'deload' && state.prescription !== undefined
      && state.prescription.programWeeksDoneAtPlan == null) return null
  // The count only rises at a week boundary, so a plan made in this training week was stamped with the
  // count that still holds: it cannot be due before the week turns. (A deload's end can come with no
  // new session, so a deload is always read.)
  if (state.phase !== 'deload' && state.prescriptionGeneratedAt != null
      && trainingWeekStartOf(state.prescriptionGeneratedAt, tz).getTime() === trainingWeekStartOf(now, tz).getTime()) return null
  return readProgramCheck(repo, userId, programId, tz, now, shape)
}

async function readProgramCheck(
  repo: Pick<ProgramPhaseRepo, 'listSessionPeriodizationForProgram' | 'listProgramCompletions' | 'listProgramPhases'>,
  userId: string, programId: string, tz: string, now: Date, shape?: ProgramCycleShape | null,
): Promise<ProgramDeloadCheck> {
  const rows = await repo.listSessionPeriodizationForProgram(userId, programId)
  if (!isProgramAligned(rows)) return { aligned: false, deloadFinished: false, trainingWeeksDone: 0, capWeeks: null, phase: null }
  const [completions, windows] = await Promise.all([
    completionsFor(repo, userId, programId, rows, tz),
    loadPhaseWindows(repo, userId, programId, shape),
  ])
  return programDeloadCheckOf(programPhaseView(rows, completions, tz, now, windows))
}

/**
 * #4291: the program's week in its phase, for the session read's label ("Accumulation · week 3 of 4"),
 * from the same `ProgramPhaseView` Plan progress reads. `readProgramDeloadCheck` skips its read when a
 * plan is not due, and the label still needs the week, so a caller that has no check of its own calls
 * this: the one extra program read (3 statements). Read-only; baseline has no week and costs nothing.
 */
export async function readProgramWeekCheck(
  repo: Pick<ProgramPhaseRepo, 'listSessionPeriodizationForProgram' | 'listProgramCompletions' | 'listProgramPhases'>,
  userId: string,
  programId: string,
  state: { phase: string } | null | undefined,
  tz: string,
  now: Date = new Date(),
  shape?: ProgramCycleShape | null,
): Promise<ProgramDeloadCheck | null> {
  if (state?.phase == null || state.phase === 'baseline') return null
  return readProgramCheck(repo, userId, programId, tz, now, shape)
}

/** #4291: the week and window the phase label shows, or null where the program has no week for it (not
 *  aligned, no cap, or the type is in another phase than the program). Same numbers as `planTimeline`. */
export function programWeekLabel(
  check: ProgramDeloadCheck | null | undefined, sessionPhase: string | null | undefined,
): { weekNumber: number; windowWeeks: number } | null {
  if (!check?.aligned || check.phase == null || check.capWeeks == null || check.phase !== sessionPhase) return null
  return { weekNumber: check.trainingWeeksDone + 1, windowWeeks: check.capWeeks }
}

/**
 * The one stored state a batch read hands `readProgramDeloadCheck` for a whole program: the program's
 * phase and count are shared by every type, so one state covers them all, but it must be a type that
 * has a phase of the program's (not still in `baseline`, which reads as no cap) and a plan the read
 * could act on. None, and the read is not made.
 */
export function programDeloadProbe<T extends { phase?: string | null; prescription?: { programWeeksDoneAtPlan?: number | null } | null }>(
  states: Iterable<T | null | undefined>,
): T | undefined {
  for (const s of states) {
    if (s?.phase == null || s.phase === 'baseline' || s.prescription == null) continue
    if (s.phase === 'deload' || s.prescription.programWeeksDoneAtPlan != null) return s
  }
  return undefined
}

/**
 * #3907: one stored state as every route that serves or acts on a stored plan must see it
 * (`servePrescriptionState`): an aged-out plan, or one whose deload has ended, comes back as `null`
 * with `prescriptionAgedOut`. On an `ai_dynamic` program an aligned program's cap decides the deload
 * (`readProgramDeloadCheck`); with no such program, or a failed read, the type's own count does.
 */
export async function serveStoredPrescription<T extends Pick<SessionPeriodization, 'prescriptionStatus' | 'prescriptionExpiresAt'>
  & Partial<Pick<SessionPeriodization, 'prescription' | 'phase' | 'sessionsInPhase' | 'programSessionId' | 'prescriptionGeneratedAt'>>>(
  repo: Pick<ProgramPhaseRepo, 'listSessionPeriodizationForProgram' | 'listProgramCompletions' | 'listProgramPhases'>
    & Partial<Pick<WorkoutRepository, 'listUnfinishedLoggedSessions'>>,
  userId: string,
  program: ({ id: string; phaseMode: string } & ProgramCycleShape) | null | undefined,
  state: T,
  tz: string,
  now: Date = new Date(),
): Promise<ServedPrescriptionState<T>> {
  const programDeload = program?.phaseMode === 'ai_dynamic' && state.phase != null
    ? await readProgramDeloadCheck(repo, userId, program.id,
      { phase: state.phase, prescription: state.prescription, prescriptionGeneratedAt: state.prescriptionGeneratedAt }, tz, now, program).catch(() => null)
    : null
  const served = servePrescriptionState(state, now, programDeload)
  // #3900 third review (1): a plan held because its workout is under way is served as the plan, as
  // `/api/workout-data` drives the bar by it. Read only when the plan would be hidden.
  if (served.prescriptionAgedOut !== true || program?.phaseMode !== 'ai_dynamic' || state.programSessionId == null) return served
  if (!(await isSessionUnderWay(repo, userId, state.programSessionId, now))) return served
  return holdPrescriptionUnderWay(state, now) as ServedPrescriptionState<T>
}

/** `deloadEndDue`'s program side from a view already read (`syncProgramPhase` returns one). */
export function programDeloadCheckOf(view: ProgramPhaseView): ProgramDeloadCheck {
  return { aligned: view.aligned, deloadFinished: programDeloadFinished(view), trainingWeeksDone: view.trainingWeeksDone, capWeeks: view.capWeeks, phase: view.phase }
}

/** The program's completions from the start of the training week its earliest phase began in: the
 *  sessions before a move in its own week decide whether that week counts. */
async function completionsFor(
  repo: Pick<ProgramPhaseRepo, 'listProgramCompletions'>, userId: string, programId: string, rows: PhaseRow[], tz: string,
): Promise<ProgramCompletion[]> {
  const starts = phasedRows(rows).map(r => r.phaseStartedAt.getTime())
  if (starts.length === 0) return []
  return repo.listProgramCompletions(userId, programId, trainingWeekStartOf(new Date(Math.min(...starts)), tz))
}
