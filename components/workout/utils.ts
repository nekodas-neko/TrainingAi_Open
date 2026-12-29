export { plateBreakdown } from '@trainingai/shared/workout/plate-loading';
import { expectedRpePrefill } from "@trainingai/shared/ai-periodization/expected-rpe";
import type { ExerciseType } from "@trainingai/shared/types/program";
import type { PhaseStatus } from "@trainingai/shared/workout/session-data";
import type { WorkoutExercise } from "@/app/api/workout-data/route";
import type { AiPrescription, AiPrescriptionExercise, PrescriptionFigures, SessionPeriodization } from "@trainingai/shared/types/ai-periodization";
import { rowUnderFull } from "@trainingai/shared/ai-periodization/prescription-figures";
import { formatDateDisplay } from "@trainingai/shared/date-utils";
import { categoricalColor } from "@trainingai/shared/chart-colors";
import { prescriptionDrivesLoad } from "@trainingai/shared/ai-periodization/apply-prescription";
import { withPrescribedBars, type RMStyleSet } from "@trainingai/shared/1rm";
import { initialSetWeight, prescribedBar } from "@trainingai/shared/workout/load-rounding";
import { BETWEEN_BLOCKS_LABEL } from "@trainingai/shared/ai-periodization/status-labels";

export const DEFAULT_SETS = 3;
export const DEFAULT_REPS = 8;
// LB-153: set colours come from the one categorical palette. Set 1 used to be amber and set 2 green,
// which elsewhere in the app mean warning and good, so a set's number read as a verdict on it.
export function setColor(i: number): string {
  return categoricalColor(i);
}

// Single-line "<weight> kg × <reps> reps" display, collapsing to "<reps> reps" for
// bodyweight exercises with no added/assisted load.
export function formatSetLoad(weight: number, reps: number, exerciseType?: ExerciseType): string {
  if (exerciseType === "bodyweight" && weight === 0) return `${reps} reps`;
  const weightStr = exerciseType === "bodyweight" && weight > 0 ? `+${weight}` : `${weight}`;
  return `${weightStr} kg × ${reps} reps`;
}

// Two-part "<weight label> / <reps label>" split for cards that style the weight and
// reps differently — weightLabel is null when there's nothing to show (bodyweight, no load).
export function formatSetLoadParts(weight: number, reps: number, exerciseType?: ExerciseType): { weightLabel: string | null; repsLabel: string } {
  if (exerciseType === "bodyweight" && weight === 0) {
    return { weightLabel: null, repsLabel: `${reps} reps` };
  }
  const weightStr = exerciseType === "bodyweight" && weight > 0 ? `+${weight} kg` : `${weight} kg`;
  return { weightLabel: weightStr, repsLabel: `× ${reps} reps` };
}

export function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export function formatSheetDate(raw: string): string {
  return formatDateDisplay(raw, "short");
}

export function mround125(value: number): number {
  return Math.max(5, Math.min(250, Math.round(value / 1.25) * 1.25));
}

export {
  MAX_BAR_KG,
  weightStepFor, mroundStep, mroundStepUp, barIsCapped,
} from "@trainingai/shared/workout/load-rounding";

type BarInputs = Pick<WorkoutExercise, "exerciseType" | "progressionStyle" | "estimated1rm" | "equipment">;

/** The bar the style prescribes for each set, after plate rounding — `null` where no style
 *  percentage sets it (bodyweight, no 1RM yet, a set past the style's length). The workout screen
 *  opens each set on this number, and `set_logs.planned_weight_kg` stores it (#2445), so the stored
 *  prescription is the bar the lifter was shown. */
export function prescribedBarWeights(ex: BarInputs | undefined, sets: number): (number | null)[] {
  const style = ex?.progressionStyle;
  const basis = ex?.estimated1rm;
  if (ex?.exerciseType === "bodyweight" || !style || !basis) return Array.from({ length: sets }, () => null);
  return Array.from({ length: sets }, (_, i) => (style[i] ? prescribedBar(basis, style[i].pct, ex.equipment) : null));
}

// Shared per-set weight derivation — used at init (launchExercise, the per-set-weights
// effect) and after an injury swap, so all three paths agree on how a set's target
// weight is picked. One Formula, One Place: the order itself is `initialSetWeight`, which the
// native app uses too.
export function computeInitialWeights(ex: WorkoutExercise | undefined, sets: number): number[] {
  const prescribed = prescribedBarWeights(ex, sets);
  return Array.from({ length: sets }, (_, i) => initialSetWeight(ex, prescribed[i]));
}

/** `plannedWeights` for the log payload: omitted when no set had a prescribed bar, so a freeform
 *  log stays bare. mroundStepUp's 5-250 clamp keeps every value inside the payload schema's bound. */
export function plannedWeightsPayload(ex: BarInputs | undefined, sets: number): (number | null)[] | undefined {
  const bars = prescribedBarWeights(ex, sets);
  return bars.some((w) => w != null) ? bars : undefined;
}

/** Issue 2200: the style the 1RM estimate scores against. Each prescribed set carries the bar it was
 *  given and the 1RM that bar came from, so hitting a rounded-up bar exactly leaves the 1RM where it
 *  was. The device estimate, the live readout and the server (via `prescriptionBasisPayload`) all
 *  read the same bars from `prescribedBarWeights`. */
export function styleWithPrescribedBars(ex: BarInputs | undefined, sets: number): RMStyleSet[] | null {
  return withPrescribedBars(ex?.progressionStyle ?? null, prescribedBarWeights(ex, sets), ex?.estimated1rm);
}

/** `prescriptionBasisKg` for the log payload: the 1RM the bars in `plannedWeights` were computed
 *  from, sent only beside them. The server scores the set against the same bar the device did. */
export function prescriptionBasisPayload(ex: BarInputs | undefined, sets: number): number | undefined {
  return plannedWeightsPayload(ex, sets) && ex?.estimated1rm ? ex.estimated1rm : undefined;
}

// Same formula used everywhere sets/reps are initialized for an exercise —
// progressionStyle's length is authoritative when present, else defaultSets.
export function exerciseSetCount(ex: { progressionStyle?: { reps: number }[] | null; defaultSets?: number | null }): number {
  return ex.progressionStyle ? ex.progressionStyle.length : (ex.defaultSets ?? DEFAULT_SETS);
}

/** #2253: the value set `i`'s RPE picker opens on — the shared expectation for the set as planned
 *  (`expectedRpePrefill`). Bodyweight work has no % to state an expectation from. */
export function rpePrefill(
  ex: { exerciseType?: string | null } | undefined,
  style: readonly { reps: number; pct?: number | null }[] | null | undefined,
  i: number,
): number {
  const set = ex?.exerciseType === 'bodyweight' ? undefined : style?.[i]
  return expectedRpePrefill(set?.pct, set?.reps)
}

export { VOICE_LOG_EXAMPLE, parseVoice, clampVoiceLogResult } from "@trainingai/shared/workout/voice-log";

// Reverts are a client-side overlay on the server prescription: the stored
// prescription stays deloaded, this swap only affects what the workout runs
// (and clears `deloaded` so the log payload and PR paths treat it as full).
/**
 * Whether the user has explicitly chosen `Full` over a deload prescription — the case where the
 * toggle's own word, **Override**, has to mean something (BF-64).
 *
 * **Keyed on the explicit choice, never on `deload === false`.** The choice state seeds `false` and
 * only adopts the prescription in an effect, so on first render `deload` is false while the
 * prescription is a deload and the user has chosen nothing. Keyed on `!deload`, a session-level
 * revert would paint full weights for a frame and then snap back.
 */
export function isFullOverride(chosen: boolean, prescribedDeload: boolean | undefined, deload: boolean): boolean {
  return chosen && prescribedDeload === true && deload === false
}

/**
 * The session-level intensity fields a log carries, and whether this screen scores it as a deload.
 *
 * #3877(a). The server records a full-weight override inside an AI deload phase as full
 * (`log-exercise.ts`, `wasOverride === true && intensityMode !== 'deload'`), but the WebView only
 * ever sent `wasOverride` from the `?wasOverride=1` URL param, which Session Select sets only when
 * readiness recommends a deload or rest. The in-screen Full toggle — the main way to override a
 * planned deload — never reached the payload, so that session still stored a 1RM of 0 and no record.
 * Either source of the override counts, and a session the user switched back to Deload is a deload.
 *
 * `isAnyDeload` mirrors the server so the local estimate and the optimistic record agree with what
 * gets stored: an override drops the AI deload phase's contribution (only an AI-dynamic session has
 * that branch on the server; a static program's deload phase still counts).
 */
export function sessionIntensityForLog(a: {
  deload: boolean
  urlOverride: boolean
  overrideFull: boolean
  phaseDeloadActive: boolean
  isAiDynamic: boolean
}): { fields: { intensityMode?: 'deload'; wasOverride?: true }; isAnyDeload: boolean } {
  const overriddenToFull = !a.deload && (a.urlOverride || a.overrideFull)
  const fields: { intensityMode?: 'deload'; wasOverride?: true } = {}
  if (a.deload) fields.intensityMode = 'deload'
  if (a.urlOverride || overriddenToFull) fields.wasOverride = true
  const phaseCounts = a.phaseDeloadActive && !(overriddenToFull && a.isAiDynamic)
  return { fields, isAnyDeload: a.deload || phaseCounts }
}

/**
 * The exercises to revert this render: the per-exercise reverts the user picked, plus — under a
 * session-level `Full` override — every deloaded exercise the prescription recorded pre-deload
 * numbers for (BF-64).
 *
 * **Why the override is a revert and not a regeneration.** Before this, choosing `Full` changed
 * nothing: `session-data.ts` applies the deload override inside an `else if` that runs only when the
 * prescription's exercise is not already deloaded, so the pipeline could ADD a deload and never
 * remove one — the toggle offered an `Override` that overrode nothing. The numbers to go back to are
 * already on the device in each exercise's `preDeload` block, so this reuses `applyDeloadReverts`:
 * no LLM call, no 429 budget, works offline. A `/prescribe` round-trip would cost a rebuild to reach
 * numbers we hold, and the route takes no intensity input at all (`PrescribeBodySchema` is
 * `excludeSessionId` + `durationPreset`), so there is no server path even in principle.
 *
 * **1RM/PR accounting follows without a separate change, and that is by design.** The revert clears
 * `deloaded`, `handleLogSet` reads the reverted array, and its gate is
 * `ex.deloaded === true || (isAnyDeload && !isBaseline)` with `deload` false under an override — so
 * a reverted exercise runs full weights and counts, and one that could not revert does not.
 *
 * An exercise with no `preDeloadStyle` is **absent by construction**, which decides the optional-
 * `preDeload` case: it stays deloaded, the conservative answer, and the prescription card names it.
 * `applyDeloadReverts` would skip it anyway; excluding it here is what lets the caller ask which
 * ones were skipped.
 */
export function deloadRevertNames(
  exercises: readonly Pick<WorkoutExercise, 'name' | 'deloaded' | 'preDeloadStyle'>[],
  perExerciseReverts: readonly string[],
  overrideFull: boolean,
): string[] {
  if (!overrideFull) return [...perExerciseReverts]
  const all = exercises.filter(ex => ex.deloaded && ex.preDeloadStyle).map(ex => ex.name)
  return [...new Set([...perExerciseReverts, ...all])]
}

/**
 * What a session-level `Full` override actually did, so the card can say it (LB-47).
 *
 * **`blocked.length === 0` is two different situations and the card was treating them as one.** It
 * meant "every deloaded exercise reverted" *and* "no exercise was deloaded at all", and the copy
 * said the first: *"Every exercise is back to its pre-deload weights and sets, and these sets count
 * toward your 1RM."* On a **session-level** deload — where the low intensities are baked into the
 * prescription's own `pct` values at generation and no exercise carries `deloaded`/`preDeload` —
 * both `deloadRevertNames` and `deloadOverrideBlocked` return empty, so the user read a confirmation
 * that the override had worked while the bar kept the deload weights. That is BF-8's complaint
 * (*"I was under the assumption I was doing my full session"*) arriving from the other side.
 *
 * **Measured against production, 2026-09-01 (LB-47).** Of 5 stored prescriptions: 1 session-level
 * deload carrying 0 exercises with `preDeload`, 2 with a per-exercise deload, 0 with both. So
 * `nothing-to-revert` is the shape the only real session deload takes.
 *
 * **#2360: read it from the list BEFORE the override, and ask whether the deload reaches the bar.**
 * It used to be handed the reverted list, where nothing is still `deloaded` once the override has
 * worked — so every whole-session deload that BF-198 made revertible read as `nothing-to-revert`,
 * and the card told the lifter his full weights were unchanged and logged as a deload. A list with
 * nothing deloaded is still two situations: a prescription that drives the load with its low
 * percentages baked in (nothing to revert), or a pending recommendation that never reached the bar,
 * which is today's emergency deload — under `Full` the program's own numbers run, and they count.
 *
 * **A deload week is two facts, and the card used to say only the false one (#2404).** It answered
 * `nothing-to-revert` ("these weights are unchanged"), but Full DOES put the deloaded exercises back
 * on their recorded full numbers, and the bar loads them. What it cannot change is the logging:
 * `isAnyDeload` includes the phase, so every set of a deload week is logged as a deload and earns no
 * 1RM. So a deload week reports the same revert it would anywhere else, with `-in-deload-week` on
 * the end to say the sets still log as a deload. It is only claimed when something was actually
 * deloaded: a deload week with nothing cut has nothing put back.
 */
export type DeloadOverrideOutcome =
  | 'none' | 'all' | 'partial' | 'nothing-to-revert'
  | 'all-in-deload-week' | 'partial-in-deload-week'

export function deloadOverrideOutcome(
  preOverrideExercises: readonly Pick<WorkoutExercise, 'name' | 'deloaded' | 'preDeloadStyle'>[],
  overrideFull: boolean,
  context: {
    periodization: Pick<SessionPeriodization, 'prescription' | 'prescriptionStatus'> | null | undefined
    deloadWeek: boolean
  },
): DeloadOverrideOutcome {
  if (!overrideFull) return 'none'
  const deloaded = preOverrideExercises.filter(ex => ex.deloaded)
  if (deloaded.length === 0) {
    // Nothing was cut, so in a deload week as anywhere else there is nothing put back. Not upgraded
    // to a `-in-deload-week` outcome: that would claim a revert that did not happen.
    if (context.deloadWeek) return 'nothing-to-revert'
    const p = context.periodization
    const reachesBar = !!p?.prescription && prescriptionDrivesLoad(p.prescription.phaseAction, p.prescriptionStatus)
    return reachesBar ? 'nothing-to-revert' : 'all'
  }
  const reverts = deloaded.every(ex => ex.preDeloadStyle) ? 'all'
    : deloaded.some(ex => ex.preDeloadStyle) ? 'partial'
    : 'nothing-to-revert'
  if (!context.deloadWeek || reverts === 'nothing-to-revert') return reverts
  return reverts === 'all' ? 'all-in-deload-week' : 'partial-in-deload-week'
}

/**
 * Issue 2750. Whether a Full override that has nothing to put back should rebuild today's
 * prescription instead of leaving the deload weights on the bar.
 *
 * Full reverts each exercise to the `preDeload` numbers its prescription recorded. A prescription
 * stored before those were written, or an exercise with no progression style, has none, and the
 * card could only say so. Rebuilding writes them for everything that can have them (the time
 * picker's rebuild already does, and was the one-tap workaround).
 *
 * True when a deloaded exercise could not revert, or when the override reverted nothing at all. Not
 * in a deload week with nothing cut: there the outcome is `nothing-to-revert` because nothing was
 * deloaded, and a rebuild would spend a model call to change nothing.
 */
export function fullOverrideNeedsRebuild(
  outcome: DeloadOverrideOutcome,
  blockedNames: readonly string[],
  deloadWeek: boolean,
): boolean {
  if (blockedNames.length > 0) return true
  return outcome === 'nothing-to-revert' && !deloadWeek
}

/** True when every set of this session is logged as a deload whatever Full does to the weights. */
export function overrideLogsAsDeloadWeek(outcome: DeloadOverrideOutcome): boolean {
  return outcome === 'all-in-deload-week' || outcome === 'partial-in-deload-week'
}

/** Whether the override really put this session back on full numbers — what the card's header,
 *  rows and the exercise chips follow (#2360). */
export function overrideRunsFull(outcome: DeloadOverrideOutcome): boolean {
  return outcome === 'all' || outcome === 'partial' || overrideLogsAsDeloadWeek(outcome)
}

/** A prescription row as it will be trained: under a working override, an exercise the deload cut
 *  shows the full numbers it recorded (`preDeload`), which is what the revert loads. One with no
 *  record stays deloaded on the bar, so it keeps its deload numbers and its Deload tag. */
export function prescriptionRowAsTrained(ex: AiPrescriptionExercise, runsFull: boolean): AiPrescriptionExercise {
  return runsFull ? rowUnderFull(ex) : ex
}

/** The prescription's "~N min of work" and weekly-volume figures as the session will be trained
 *  (#2403). Under a working override they are the stored `fullSession` block — the same rows
 *  `prescriptionRowAsTrained` shows, costed by the engine. Everywhere else, and on a prescription
 *  stored before that block existed, they are the stored figures exactly as before. */
export function prescriptionFiguresAsTrained(
  prescription: Pick<AiPrescription, 'estimatedSessionDurationMin' | 'weeklyVolumeContribution' | 'fullSession'>,
  runsFull: boolean,
): PrescriptionFigures {
  if (runsFull && prescription.fullSession) return prescription.fullSession
  return {
    estimatedSessionDurationMin: prescription.estimatedSessionDurationMin,
    weeklyVolumeContribution: prescription.weeklyVolumeContribution,
  }
}

/** Deloaded exercises a session-level override could NOT revert, because the prescription carried
 *  no `preDeload` block for them. Named on the card: silently reverting some and not others, with
 *  nothing on screen saying which, is the failure the fix would otherwise introduce. */
export function deloadOverrideBlocked(
  exercises: readonly Pick<WorkoutExercise, 'name' | 'deloaded' | 'preDeloadStyle'>[],
  overrideFull: boolean,
): string[] {
  return overrideFull ? exercises.filter(ex => ex.deloaded && !ex.preDeloadStyle).map(ex => ex.name) : []
}

export function applyDeloadReverts(
  exercises: WorkoutExercise[],
  revertedNames: string[],
): WorkoutExercise[] {
  if (revertedNames.length === 0) return exercises;
  return exercises.map(ex =>
    ex.deloaded && ex.preDeloadStyle && revertedNames.includes(ex.name)
      ? {
          ...ex,
          deloaded: false,
          deloadReverted: true,
          progressionStyle: ex.preDeloadStyle,
          defaultSets: ex.preDeloadSets ?? ex.defaultSets,
        }
      : ex,
  );
}

// Most-frequent weight across a set's logged weights — the representative "bar load"
// for a compact per-exercise summary. Returns null for an empty list.
export function modalWeight(weights: number[]): number | null {
  if (weights.length === 0) return null;
  const counts = new Map<number, number>();
  for (const w of weights) counts.set(w, (counts.get(w) ?? 0) + 1);
  let best = weights[0], bestCount = 0;
  for (const w of weights) {
    const c = counts.get(w)!;
    if (c > bestCount) { best = w; bestCount = c; }
  }
  return best;
}

// Mean of the non-null reps across a set list; null when there are no reps.
// `rounding` collapses the fractional mean to an integer: 'round' (default) for
// "average" displays like the calendar day-detail; 'floor' for the pre-workout
// "last time" preview, where rounding up shows a rep count higher than all but
// one set achieved (e.g. 8,8,8,10 → "9"), which reads as inflated.
export function avgReps(reps: (number | null)[], rounding: 'round' | 'floor' = 'round'): number | null {
  const valid = reps.filter((r): r is number => r != null);
  if (valid.length === 0) return null;
  const mean = valid.reduce((a, b) => a + b, 0) / valid.length;
  return rounding === 'floor' ? Math.floor(mean) : Math.round(mean);
}


/**
 * The context line in the active workout's header — phase, position, and whether today is a deload.
 *
 * **`isDeloadActive` answers the wrong question** (BF-8). It means "is the current PHASE a deload
 * week", so a deload the prescription applied for its own reasons — a readiness-driven, auto-applied
 * one — printed as an ordinary session all the way to the last set. The owner trained one believing
 * it was a full session and said so: *"I was under the assumption I was doing my full session but it
 * looks like it has been deload... its too hidden."*
 *
 * So a session deload is called out too, and it keeps the phase context rather than replacing it: a
 * phase deload has no cycle position worth printing, but a readiness deload inside Accumulation
 * still happens somewhere, and dropping "Accumulation · S1" to say "Deload" alone trades one missing
 * fact for another.
 *
 * Extracted here rather than written inline because the identical predicate governs the pre-workout
 * intensity toggle, and a fix to one surface alone leaves the other lying — which is the
 * sibling-surface sweep `CLAUDE.md` requires. Also because both vitest projects run in `node`, where
 * a `.tsx` cannot be imported: a string helper is the part that can actually be pinned.
 */
export function sessionContextLabel(
  phaseStatus: PhaseStatus | null | undefined,
  sessionIsDeload: boolean,
): string {
  if (phaseStatus?.isDeloadActive) return "Deload · ";
  const deload = sessionIsDeload ? "Deload · " : "";
  if (!phaseStatus) return deload;
  if (phaseStatus.blockComplete) return `${BETWEEN_BLOCKS_LABEL} · ${deload}`;
  const position = phaseStatus.openEnded
    ? `S${phaseStatus.phaseSessionNumber}`
    : `C${phaseStatus.cycleInPhase}/${phaseStatus.totalPhaseCycles}`;
  return `${phaseStatus.phase.name} · ${position} · ${deload}`;
}
