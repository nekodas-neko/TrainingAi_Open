"use client";

import { useState } from "react";
import { formatLoadKg } from "@trainingai/shared/format/units";
import { useTransitionRouter } from "@/lib/view-transition";
import { toast } from "sonner";
import { CheckIcon, XIcon, SparklesIcon, ChevronDownIcon, ArrowRightIcon, PlusIcon, AlertTriangleIcon, BatteryLowIcon, TrendingUpIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "@/components/ui/collapsible";
import { cn } from "@trainingai/shared/utils";
import type { AiPrescription, PrescriptionStatus, PeriodizationPhase } from "@trainingai/shared/types/ai-periodization";
import { planRowNote } from "@trainingai/shared/ai-periodization/plan-note";
import { LOW_CONFIDENCE_THRESHOLD } from "@trainingai/shared/ai-periodization/confidence";
import { explainExerciseChoice } from "@trainingai/shared/ai-periodization/explain";
import { prescriptionDrivesLoad } from "@trainingai/shared/ai-periodization/apply-prescription";
import { mroundStepUp, weightStepFor, overrideRunsFull, overrideLogsAsDeloadWeek, prescriptionRowAsTrained, prescriptionFiguresAsTrained, type DeloadOverrideOutcome } from "@/components/workout/utils";
import { intensityZoneForPct } from "@trainingai/shared/workout/intensity-zone";
import { isBodyweightType } from "@trainingai/shared/1rm";
import { RoleChip } from "./role-chip";
import { invalidatePrescriptionChanged } from "@/lib/cache-groups";
import { UNCLASSIFIED_EXERCISE_ROLE } from '@trainingai/shared/workout/exercise-role';

export interface ExerciseSignal {
  role: string;
  rm1Trend: 'up' | 'flat' | 'down';
  rm1ChangeKg: number;
}

interface AiPrescriptionCardProps {
  prescription: AiPrescription;
  prescriptionStatus: PrescriptionStatus;
  // Live estimated 1RM per session-exercise id — the same basis the bar loads from,
  // so the weight shown here matches what the workout actually prescribes.
  liveOneRm: Record<string, number | null>;
  // Per session-exercise id: how the last working set is pushed to grow 1RM.
  lastSetModeById?: Record<string, 'amrap' | 'plus1' | undefined>;
  // Per session-exercise id: equipment tags, so the displayed weight rounds to the same
  // step (2.5kg barbell vs 1.25kg default) the workout screen actually loads.
  equipmentById?: Record<string, string[] | undefined>;
  // Per session-exercise id: 'weighted' | 'bodyweight'. A bodyweight 1RM change in kg is a change
  // in an internal index, not in weight lifted, so the rationale must not quote it (Q-19).
  exerciseTypeById?: Record<string, string | undefined>;
  // Per session-exercise id: signals that shaped the choice (role, 1RM trend).
  exerciseSignalsById?: Record<string, ExerciseSignal | undefined>;
  /** BF-64: the user picked `Full` over a deload prescription and the revert is running. Once the
   *  revert has actually put the session back on full numbers (`overrideOutcome` all or partial),
   *  the header, the rows and their tags describe that session rather than the deload it replaced
   *  (#2360) — the card is read as "what am I about to train", and the override box keeps the fact
   *  that a deload was recommended. */
  overrideFull?: boolean;
  /** Deloaded exercises the override could not revert (the prescription carried no `preDeload` for
   *  them). Named, because silently reverting some and not others is what would mislead. */
  overrideBlockedNames?: string[];
  /** What the override actually did (LB-47) — `blocked.length === 0` cannot tell
   *  "everything reverted" from "there was nothing to revert". */
  overrideOutcome?: DeloadOverrideOutcome;
  sessionId: string;
  onStatusChange: (newStatus: PrescriptionStatus) => void;
  onPhaseChanged?: () => void;
}

/**
 * What starting the workout without answering this card will actually do (BF-156).
 *
 * Owner: *"what happens if I dont select to apply the session? Its pretty easy to miss that
 * button."* There are two answers and they are opposite. `prescriptionDrivesLoad` splits the five
 * phase actions: a pending `stay` or `transition_recommended` already drives today's loads, so
 * ignoring the button costs only the phase decision; a pending `deload_recommended`,
 * `session_swap_recommended` or `rest_day_recommended` does not, so ignoring it silently trains the
 * program's base progression style instead of what is on screen.
 *
 * **The card's own two button blocks split on a DIFFERENT axis**, which is why saying nothing was
 * not neutral: `transition_recommended` and `deload_recommended` share the "Move to …" block while
 * having opposite load consequences, and `stay` shares "Accept" with `session_swap_recommended`. So
 * the shape of the buttons is not a reliable signal either way, and this reads the rule instead.
 *
 * Read from `prescriptionDrivesLoad`, never a second copy of the split — one formula, one place.
 */
function ConsequenceLine({ drivesLoad, action }: { drivesLoad: boolean; action: 'accept' | 'move' }) {
  if (drivesLoad) {
    return (
      <p className="text-[11px] leading-relaxed text-muted-foreground">
        Today&apos;s numbers are already loaded — {action === 'move' ? 'moving' : 'accepting'} only
        settles the phase decision.
      </p>
    );
  }
  // Bold rather than a second amber panel: the low-confidence warning above already owns that shape
  // in this block, and two stacked panels read as one thing to scroll past.
  return (
    <p className="text-[11px] font-semibold leading-relaxed text-accent-amber">
      Start the workout without {action === 'move' ? 'choosing' : 'accepting'} and you&apos;ll train the
      program&apos;s normal loads, not these.
    </p>
  );
}

export function AiPrescriptionCard({
  prescription,
  prescriptionStatus,
  liveOneRm,
  lastSetModeById,
  equipmentById,
  exerciseTypeById,
  exerciseSignalsById,
  sessionId,
  onStatusChange,
  onPhaseChanged,
  overrideFull = false,
  overrideBlockedNames = [],
  overrideOutcome = 'none',
}: AiPrescriptionCardProps) {
  const router = useTransitionRouter();
  const [expanded, setExpanded] = useState(prescriptionStatus === 'pending');
  const [showWhy, setShowWhy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [confirmLow, setConfirmLow] = useState(false);

  const reasons = prescription.confidenceReasons ?? [];
  // Deload sessions report confidence 1.0 deterministically — never gate them.
  const isLowConfidence = !prescription.deload && prescription.confidence < LOW_CONFIDENCE_THRESHOLD;

  const isAutoApplied = prescriptionStatus === 'auto_applied';
  const isAccepted = prescriptionStatus === 'accepted';
  const isDismissed = prescriptionStatus === 'dismissed';
  const isPending = prescriptionStatus === 'pending';
  const isTransitionRecommended = prescription.phaseAction === 'transition_recommended';
  const isDeloadRecommended = prescription.phaseAction === 'deload_recommended';
  const drivesLoad = prescriptionDrivesLoad(prescription.phaseAction, prescriptionStatus);
  // A transition whose target is accumulation means the deload (recovery) block is done
  // and a fresh cycle is starting — offer building a new program as an alternative.
  const isCycleRestart = isTransitionRecommended && prescription.phase === 'accumulation';
  const runsFull = overrideFull && overrideRunsFull(overrideOutcome);
  // #2404: Full put the weights back, but a deload week still logs every set as a deload.
  const loggedAsDeload = overrideFull && overrideLogsAsDeloadWeek(overrideOutcome);
  // #2403: the minutes and the weekly-volume pills follow the rows — under Full, the full session.
  const figures = prescriptionFiguresAsTrained(prescription, runsFull);

  // Exercises dropped for this cycle are not part of today's session — workout-data filters
  // them out of what actually loads, so the card must not advertise them either (the
  // AiPrescription type states this contract). The reasoning text names what was dropped.
  const droppedIds = new Set(prescription.droppedExerciseIds ?? []);
  const shownExercises = prescription.exercises.filter(ex => !droppedIds.has(ex.sessionExerciseId));

  async function respond(action: 'accept' | 'dismiss') {
    setLoading(true);
    try {
      const res = await fetch(`/api/ai-periodization/session/${sessionId}/respond`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      if (res.ok) {
        const data = await res.json();
        // Not awaited: the native SQLite deletes can queue for seconds, and the sync mirrors and the
        // invalidation tick are already set before the call returns, so the refetch the status
        // change starts cannot read the old prescription (issue 2831).
        invalidatePrescriptionChanged(sessionId).catch(() => {});
        onStatusChange(data.prescriptionStatus);
      } else {
        toast.error("Couldn't save — try again");
      }
    } finally {
      setLoading(false);
    }
  }

  async function executeTransition(newPhase: PeriodizationPhase) {
    setLoading(true);
    try {
      const res = await fetch(`/api/ai-periodization/session/${sessionId}/transition`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newPhase }),
      });
      if (res.ok) {
        await invalidatePrescriptionChanged(sessionId);
        // Client-fired regeneration, same reliability reasoning as the open-time and
        // completion-time triggers in workout-screen.tsx. Fire-and-forget: the transition leaves
        // the slot in the pending state server-side, so the pre-workout poll recovers it if this
        // call is lost.
        fetch(`/api/ai-periodization/session/${sessionId}/prescribe`, { method: 'POST' })
          .then(r => { if (r.ok) invalidatePrescriptionChanged(sessionId).catch(() => {}); })
          .catch(() => {});
        onPhaseChanged?.();
      } else {
        toast.error("Couldn't start transition — try again");
      }
    } finally {
      setLoading(false);
    }
  }

  const phaseLabel: Record<string, string> = {
    accumulation: 'Accumulation',
    intensification: 'Intensification',
    realisation: 'Realisation',
    deload: 'Deload',
  };

  return (
    <div className={cn(
      "rounded-xl border px-4 py-3 space-y-2 transition-all",
      isDismissed ? "border-border/40 opacity-50" : "border-brand/30 bg-brand/8",
      (isAccepted || isAutoApplied) && "border-accent-green/40 bg-accent-green/8",
    )}>
      <Collapsible open={expanded} onOpenChange={setExpanded}>
      <CollapsibleTrigger className="w-full flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <SparklesIcon className={cn(
            "h-4 w-4 flex-none",
            isDismissed ? "text-muted-foreground" : (isAccepted || isAutoApplied) ? "text-accent-green" : "text-brand",
          )} />
          <div className="text-left min-w-0">
            <p className={cn(
              "text-sm font-semibold truncate",
              isDismissed ? "text-muted-foreground" : (isAccepted || isAutoApplied) ? "text-accent-green" : "text-brand",
            )}>
              AI Prescription · {runsFull ? "Full" : (phaseLabel[prescription.phase] ?? prescription.phase)}
              {isAutoApplied && " · Auto-applied"}
              {isAccepted && " · Accepted"}
              {isDismissed && " · Dismissed"}
            </p>
            <p className="text-[11px] text-muted-foreground truncate">
              {prescription.deload
                ? (loggedAsDeload ? "Full weights, logged as deload" : runsFull ? "Deload overridden" : "Deload session")
                : `Confidence ${Math.round(prescription.confidence * 100)}%`}
              {/* "of work", not a bare number (BF-196). The estimate is measured against the
                  WORKING budget — the session budget minus the measured warm-up carve-out — so on a
                  60-minute session it reads 51 and the only available reading was "nine short". It
                  was exactly full: 51 planned against a 51-minute working budget.

                  The wording matches SessionDurationPicker, which renders the SAME number directly
                  above this card and already named it. Two phrasings for one quantity, six lines
                  apart in pre-workout-screen, is the divergence worth more than the nicer phrase. */}
              {figures.estimatedSessionDurationMin > 0 && ` · ~${figures.estimatedSessionDurationMin} min of work`}
              {/* Once a transition has been APPLIED (auto or accepted) the action is history —
                  still calling it "suggested" would invite a tap on a decision already made. */}
              {isTransitionRecommended && (isPending
                ? (prescription.typeOnlyMove ? " · Phase transition suggested" : " · Program phase move suggested")
                : ` · ${prescription.typeOnlyMove ? 'Moved' : 'Program moved'} to ${phaseLabel[prescription.phase] ?? prescription.phase}`)}
              {isDeloadRecommended && isPending && " · Deload recommended"}
              {/* The prescription is still a deload; the session about to run is not. Both facts,
                  because the card describing only the first is what made the toggle read as a lie.
                  Once the override has worked, "Deload overridden" above already says both. */}
              {overrideFull && !runsFull && " · Full override on"}
            </p>
          </div>
        </div>
        <ChevronDownIcon className={cn("h-4 w-4 text-muted-foreground flex-none transition-transform", expanded && "rotate-180")} />
      </CollapsibleTrigger>

      <CollapsibleContent>
        <div className="space-y-2 pt-1 border-t border-brand/20">
          {/* BF-64. Stated inside the card rather than on the toggle: the toggle says what WILL run,
              this says what the prescription said and what is happening to it. The blocked list is
              the part that cannot be left out — reverting most exercises and quietly leaving two
              deloaded, with nothing on screen naming them, is the failure this fix would otherwise
              introduce while fixing the first one. */}
          {overrideFull && (
            <div className="flex items-start gap-1.5 rounded-lg border border-border bg-muted/40 px-2.5 py-2">
              <TrendingUpIcon className="h-3.5 w-3.5 flex-none mt-0.5 text-muted-foreground" />
              <div className="space-y-1">
                <p className="text-[11px] font-semibold">
                  {overrideOutcome === 'nothing-to-revert'
                    ? "Full is on, but these weights are unchanged"
                    : loggedAsDeload
                    ? "Running full weights in your deload week"
                    : "Running full, overriding the deload"}
                </p>
                {loggedAsDeload ? (
                  /* #2404. Its own paragraph rather than more branches in the chain below: that chain
                     is guarded as "nothing to revert, else the blocked check" and says "these sets
                     count toward your 1RM", which a deload week must not. */
                  <p className="text-2xs text-muted-foreground leading-relaxed">
                    {overrideOutcome === 'all-in-deload-week'
                      ? "Every exercise is back to its pre-deload weights and sets. This is your deload week, so these sets are still logged as a deload and do not count toward your 1RM."
                      : `Most exercises are back to their pre-deload weights and sets. ${
                          overrideBlockedNames.length === 1
                            ? `${overrideBlockedNames[0]} stays`
                            : `${overrideBlockedNames.slice(0, -1).join(", ")} and ${overrideBlockedNames.at(-1)} stay`
                        } deloaded, because the prescription did not record full numbers for ${
                          overrideBlockedNames.length === 1 ? "it" : "them"
                        }. This is your deload week, so every set is logged as a deload and none count toward your 1RM.`}
                  </p>
                ) : (
                <p className="text-[11px] text-muted-foreground leading-relaxed">
                  {/* LB-47. `blocked.length === 0` used to render the "every exercise is back" line
                      for BOTH "everything reverted" and "there was nothing to revert", so the card
                      confirmed an override that had not happened.
                      #2131. Nothing to revert used to be every whole-session deload; since BF-198
                      those record `preDeload` for each exercise with a progression style, so what is
                      left is a prescription stored before that, or exercises with no style. The old
                      line sent him to "a new prescription", which nothing on screen can ask for. */}
                  {overrideOutcome === 'nothing-to-revert'
                    ? "This prescription has no full numbers recorded to go back to, so today's targets stay as they are and these sets are logged as a deload. Full numbers are recorded for every exercise with a progression style — give any exercise without one a style in the program editor, and the next prescription will have them."
                    : overrideBlockedNames.length === 0
                    ? "Every exercise is back to its pre-deload weights and sets, and these sets count toward your 1RM."
                    : `Most exercises are back to their pre-deload weights and sets. ${
                        overrideBlockedNames.length === 1
                          ? `${overrideBlockedNames[0]} stays`
                          : `${overrideBlockedNames.slice(0, -1).join(", ")} and ${overrideBlockedNames.at(-1)} stay`
                      } deloaded — the prescription did not record full numbers for ${
                        overrideBlockedNames.length === 1 ? "it" : "them"
                      }, so ${overrideBlockedNames.length === 1 ? "its" : "their"} sets will not count toward your 1RM.`}
                </p>
                )}
              </div>
            </div>
          )}
          {/* An auto-applied transition changed the load without the lifter pressing anything,
              so its justification leads the card rather than sitting under the exercise list. */}
          {prescription.transitionRationale && (
            <div className="flex items-start gap-1.5 rounded-lg border border-brand/40 bg-brand/10 px-2.5 py-2">
              <TrendingUpIcon className="h-3.5 w-3.5 text-brand flex-none mt-0.5" />
              <div className="space-y-1">
                <p className="text-[11px] font-semibold text-brand">
                  Program moved to {phaseLabel[prescription.phase] ?? prescription.phase}
                </p>
                <p className="text-[11px] text-muted-foreground leading-relaxed">
                  {prescription.transitionRationale}
                </p>
              </div>
            </div>
          )}
          <div className="space-y-1.5">
            {shownExercises.map(prescribed => {
              // #2360: under a working Full override the row shows what the bar will load. It kept
              // listing 2×6 @ 50% with a Deload tag above a session already back at 3×8 @ 75%.
              const ex = prescriptionRowAsTrained(prescribed, runsFull);
              const oneRm = liveOneRm[ex.sessionExerciseId] ?? null;
              // A bodyweight 1RM is an internal index derived from reps (BF-149), not a load, so a
              // percentage of it is not kilograms — the card was printing `@ 85kg (66%)` against a
              // Hanging Leg Raise, which has no bar to load (BF-162). Q-19 established the rule and
              // applied it to the rationale only; this is the same rule on the exercise rows.
              //
              // Falls through to the `@ ${ex.pct}%` branch the card already renders when a 1RM is
              // missing. Deliberately NOT relabelled as added weight: 85 is 66% of a 128 index, so
              // calling it "added" would turn a visibly absurd number into a plausible wrong one.
              const weightKg = oneRm != null && !isBodyweightType(exerciseTypeById?.[ex.sessionExerciseId])
                ? mroundStepUp(oneRm * ex.pct / 100, weightStepFor(equipmentById?.[ex.sessionExerciseId]))
                : null;
              const mode = lastSetModeById?.[ex.sessionExerciseId];
              const role = exerciseSignalsById?.[ex.sessionExerciseId]?.role;
              // Deload drops well below the working %, so the "band" would mislabel a light
              // recovery load as endurance — only annotate the zone on normal prescriptions.
              const zone = ex.deloaded ? null : intensityZoneForPct(ex.pct);
              return (
                <div key={ex.sessionExerciseId} className="text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-foreground font-medium truncate">{ex.name}</span>
                    <RoleChip role={role} className="!text-[9px] !px-1.5" />
                  </div>
                  <div className="flex items-center justify-between gap-2 mt-0.5">
                    {zone ? (
                      <span
                        className="inline-block flex-none rounded-full bg-muted/70 px-1.5 py-0.5 text-[9px] font-medium text-muted-foreground"
                        // **The chip is named from LOAD ALONE, and the tooltip used to claim reps
                        // it cannot see (BF-163).** `intensityZoneForPct` reads only the %1RM, so a
                        // 72.5% prescription is "Hypertrophy" by the band's own definition — while
                        // `typically 8–12 reps` sat one line above a prescribed 2×6, which the same
                        // table calls Strength. The load and the reps genuinely disagree here; the
                        // honest fix is for the chip to claim only what it measures rather than to
                        // guess which side is right. Judging the pair together is the better answer
                        // and needs a rule for the disagreement — see BF-163's Keep, Lane A.
                        title={`${zone.label} · ${zone.range} of 1RM — named from load alone`}
                      >
                        {zone.label} · {zone.range}
                      </span>
                    ) : <span />}
                    <span className="text-muted-foreground flex-none tabular-nums whitespace-nowrap">
                      {ex.sets}×{ex.reps}
                      {weightKg != null
                        ? ` @ ${formatLoadKg(weightKg)} (${ex.pct}%)`
                        : ` @ ${ex.pct}%`
                      }
                      {/* Whole minutes only when the rest IS whole minutes: a Quick day shortens
                          rest to 90 s or 70 s (#2284), and rounding that to "2min" hid it. */}
                      {" · "}{ex.restSec >= 60 && ex.restSec % 60 === 0 ? `${ex.restSec / 60}min` : `${ex.restSec}s`} rest
                    </span>
                  </div>
                  {mode && (
                    <p className="text-[10px] text-brand/80 mt-0.5">
                      {mode === 'amrap'
                        ? `Last set: AMRAP — beat ${ex.reps} reps to grow your 1RM`
                        : `Last set: ${ex.reps + 1} reps (+1) to nudge your 1RM`}
                    </p>
                  )}
                  {ex.deloaded && (
                    <p className="mt-0.5 flex items-center gap-1 text-[10px] font-medium text-accent-amber">
                      <BatteryLowIcon className="h-3 w-3" />
                      {ex.deloadNote ?? "Deload"}
                    </p>
                  )}
                  {!ex.deloaded && planRowNote(ex, prescription.checkinHold).note && (
                    <p className="mt-0.5 text-[10px] text-muted-foreground">{planRowNote(ex, prescription.checkinHold).note}</p>
                  )}
                </div>
              );
            })}
          </div>

          {prescription.reasoning && (
            <p className="text-[11px] text-muted-foreground italic border-t border-brand/10 pt-1.5">
              {prescription.reasoning}
            </p>
          )}

          {/* Per-muscle weekly volume this prescription contributes (sets/week), mirroring the
              workout-review sheet's weekly-impact pills — highest-volume muscles first. */}
          {Object.keys(figures.weeklyVolumeContribution ?? {}).length > 0 && (
            <div className="flex flex-wrap gap-1.5 border-t border-brand/10 pt-1.5">
              {Object.entries(figures.weeklyVolumeContribution)
                .sort((a, b) => b[1] - a[1])
                .map(([muscle, sets]) => (
                  <span key={muscle} className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-500">
                    {muscle} {Math.round(sets * 10) / 10} set{sets === 1 ? "" : "s"}/wk
                  </span>
                ))}
            </div>
          )}

          <Collapsible open={showWhy} onOpenChange={setShowWhy} className="border-t border-brand/10 pt-1.5">
            <CollapsibleTrigger className="flex items-center gap-1 text-[11px] font-medium text-brand">
              <ChevronDownIcon className={cn("h-3 w-3 transition-transform", showWhy && "rotate-180")} />
              Why these reps/sets?
            </CollapsibleTrigger>
            <CollapsibleContent>
              <div className="mt-1.5 space-y-2">
                {shownExercises.map(ex => {
                  const sig = exerciseSignalsById?.[ex.sessionExerciseId];
                  const bullets = explainExerciseChoice({
                    phase: prescription.phase,
                    role: sig?.role ?? UNCLASSIFIED_EXERCISE_ROLE,
                    rm1Trend: sig?.rm1Trend ?? 'flat',
                    rm1ChangeKg: sig?.rm1ChangeKg ?? 0,
                    lastSetMode: lastSetModeById?.[ex.sessionExerciseId],
                    exerciseType: exerciseTypeById?.[ex.sessionExerciseId],
                  });
                  return (
                    <div key={ex.sessionExerciseId}>
                      <p className="text-[11px] font-medium text-foreground">{ex.name}</p>
                      <ul className="list-disc pl-4 text-[10px] text-muted-foreground space-y-0.5">
                        {bullets.map((b, i) => <li key={i}>{b}</li>)}
                      </ul>
                    </div>
                  );
                })}
              </div>
            </CollapsibleContent>
          </Collapsible>

          {!prescription.deload && reasons.length > 0 && (
            <div className="text-[10px] text-muted-foreground border-t border-brand/10 pt-1.5">
              <p className="font-medium mb-0.5">Why {Math.round(prescription.confidence * 100)}% confidence:</p>
              <ul className="list-disc pl-4 space-y-0.5">
                {reasons.map((r, i) => <li key={i}>{r}</li>)}
              </ul>
              <p className="mt-1 italic">Confidence rises as you log more sessions of this type, morning check-ins, and recovery data (sleep / HRV).</p>
            </div>
          )}

          {isPending && (isTransitionRecommended || isDeloadRecommended) && (
            <div className="space-y-1.5 pt-1">
              {/* Both actions land here and they disagree: a transition's numbers are already
                  loaded, a deload's are not. Not under a working Full override: the rows above
                  are then the program's normal loads, so "not these" would be false (#2360). */}
              {!runsFull && <ConsequenceLine drivesLoad={drivesLoad} action="move" />}
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  className="flex-1 h-8 text-xs border-orange-500/50 text-orange-600 dark:text-orange-400 hover:bg-orange-500/10"
                  disabled={loading}
                  // #3799: a deload offered for one day's reason lightens this session only, so the
                  // button accepts it and the phase stays where it is. A planned move still transitions.
                  onClick={() => (isDeloadRecommended ? respond('accept') : executeTransition(prescription.phase))}
                >
                  <ArrowRightIcon className="h-3.5 w-3.5 mr-1" />
                  {/* #3766: a planned move is the program's, so it names it; a one-day deload stays this
                      session's, and so does a deload's way out while the program waits for its switch-over. */}
                  {isCycleRestart ? 'Continue' : 'Move'}{isTransitionRecommended && !prescription.typeOnlyMove ? ' the program' : ''} to {phaseLabel[prescription.phase] ?? prescription.phase}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-8 text-xs text-muted-foreground hover:text-foreground"
                  disabled={loading}
                  onClick={() => respond('dismiss')}
                >
                  <XIcon className="h-3.5 w-3.5 mr-1" />
                  Skip
                </Button>
              </div>
              {isCycleRestart && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="w-full h-8 text-xs text-brand hover:bg-brand/10"
                  disabled={loading}
                  onClick={() => router.push('/program?new=program')}
                >
                  <PlusIcon className="h-3.5 w-3.5 mr-1" />
                  New program
                </Button>
              )}
            </div>
          )}
          {isPending && !isTransitionRecommended && !isDeloadRecommended && (
            <div className="space-y-1.5 pt-1">
              {isLowConfidence && (
                <div className="flex items-start gap-1.5 rounded-lg border border-accent-amber/40 bg-accent-amber/10 px-2.5 py-2">
                  <AlertTriangleIcon className="h-3.5 w-3.5 text-accent-amber flex-none mt-0.5" />
                  <p className="text-[11px] text-accent-amber">
                    Low confidence ({Math.round(prescription.confidence * 100)}%){reasons.length > 0 ? ' — see the factors above' : ''}. Review before applying.
                  </p>
                </div>
              )}
              <ConsequenceLine drivesLoad={drivesLoad} action="accept" />
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  className={cn(
                    "flex-1 h-8 text-xs",
                    isLowConfidence && confirmLow
                      ? "border-destructive/60 text-destructive hover:bg-destructive/10"
                      : "border-accent-green/50 text-accent-green hover:bg-accent-green/10",
                  )}
                  disabled={loading}
                  onClick={() => {
                    if (isLowConfidence && !confirmLow) { setConfirmLow(true); return; }
                    respond('accept');
                  }}
                >
                  <CheckIcon className="h-3.5 w-3.5 mr-1" />
                  {isLowConfidence ? (confirmLow ? 'Confirm — apply anyway' : 'Apply anyway') : 'Accept'}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="flex-1 h-8 text-xs text-muted-foreground hover:text-foreground"
                  disabled={loading}
                  onClick={() => respond('dismiss')}
                >
                  <XIcon className="h-3.5 w-3.5 mr-1" />
                  Dismiss
                </Button>
              </div>
            </div>
          )}
        </div>
      </CollapsibleContent>
      </Collapsible>
    </div>
  );
}
