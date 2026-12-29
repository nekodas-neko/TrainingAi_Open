import { useState } from 'react';
import { formatDateDisplay, todayInTz } from '@trainingai/shared/date-utils';
import {
  AppButton,
  AppText,
  Badge,
  IconButton,
  Notice,
  Sheet,
  Stack,
  StateCard,
} from '../../../shared/ui';
import { useWorkoutContext } from '../WorkoutProvider';
import { useWorkoutJournal } from '../logging/WorkoutJournalProvider';
import { ExercisePreviewCard } from '../components/ExercisePreviewCard';
import { StartWorkoutCard } from '../components/StartWorkoutCard';
import { SessionExerciseList } from '../components/SessionExerciseList';
import { WorkoutLayout } from '../components/WorkoutLayout';
import { PrescriptionControls } from '../components/PrescriptionControls';
import { ExerciseHistory } from '../components/ExerciseHistory';
import { useSessionPreparation } from '../data/useSessionPreparation';
import { useWorkoutResource } from '../data/WorkoutDataProvider';
import { injurySpec } from '../data/models';
import { activeInjuredMuscles } from '@trainingai/shared/workout/injury-context';
import { normalizeMuscle } from '@trainingai/shared/muscles';
import { LiftCoachMenu } from '../../coach/components/LiftCoachMenu';
import { lastComparableLoads, planStartModel } from '../data/plan-start';
import { useWeightUnits } from '../logging/WorkoutJournalProvider';
import { SignInCard } from '../../account/components/SignIn';
import { formatSessionLength, spokenDurations } from '@trainingai/shared/format/units';
import { useBreakChoice } from '../../home/data/useBreakChoice';
import { useStartedWith } from '../components/useStartedWith';

export function SessionScreen({
  sessionId,
  openAccount,
  openWorkout,
  closeSession,
  initialFullOverride = false,
}: {
  sessionId: string | null;
  openAccount: () => void;
  openWorkout: (id: string) => void;
  closeSession: () => void;
  initialFullOverride?: boolean;
}) {
  const workout = useWorkoutContext();
  const journal = useWorkoutJournal();
  const injuries = useWorkoutResource(injurySpec);
  const injuredMuscles = activeInjuredMuscles(injuries.data ?? []).map(normalizeMuscle);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [historyLift, setHistoryLift] = useState<{ name: string; id: string } | null>(null);
  const original = workout.catalog?.program?.sessions.find(
    (session) => session.id === sessionId,
  );
  const program = workout.catalog?.program;
  const breakChoice = useBreakChoice();
  const preparation = useSessionPreparation(
    original,
    program?.id,
    program?.phaseMode === 'ai_dynamic',
    initialFullOverride,
    program?.phaseMode === 'ai_dynamic' && breakChoice.lighter,
  );
  // #5309: mid-workout, what this screen draws is what the workout started with.
  const session = useStartedWith(preparation.session, program?.phaseMode);
  const held = session !== preparation.session;
  const selected = session?.exercises.find((exercise) => exercise.id === selectedId);
  const today = todayInTz(workout.timezone);
  const activeWorkout = journal.data.workouts.find((workout) => workout.status === 'active');
  const active = !!activeWorkout;
  // Every Start on this screen. A list asked for and still loading is not the one that would be
  // trained. With a workout under way the button resumes it and starts no list.
  const startDisabled =
    preparation.action.busy ||
    !!preparation.parseError ||
    (!active && (preparation.deloadLoading || preparation.fullLoading));
  const units = useWeightUnits();
  const done =
    session?.exercises
      .filter((exercise) => exercise.loggedDate === today)
      .map((exercise) => exercise.id) ?? [];
  const allDone =
    !!session?.exercises.length && done.length === session.exercises.length && !active;
  const date = formatDateDisplay(today, 'long');
  const plan =
    session && program
      ? planStartModel({
          aiDynamic: program.phaseMode === 'ai_dynamic',
          sessionId: session.id,
          sessionName: session.name,
          isBaseline: session.isBaseline,
          exercises: session.exercises,
          asSent: preparation.asSent,
          durationMinutes: session.durationMinutes,
          phaseDetail: session.phaseDetail ?? session.phase ?? null,
          preparing: session.prescriptionPending,
          prescription: preparation.prescribedState?.prescription,
          prescriptionStatus: preparation.prescribedState?.prescriptionStatus,
          aiDrivesLoad: preparation.aiDrivesLoad,
          deloadChosen: preparation.deload,
          deloadLoading: preparation.deloadLoading,
          deloadFailure: preparation.deloadFailure,
          previousTops: lastComparableLoads(journal.data.workouts, session.id, units),
          active: activeWorkout
            ? {
                sessionId: activeWorkout.sessionId,
                sessionName: activeWorkout.sessionName,
                intensityMode: activeWorkout.intensityMode,
              }
            : null,
          units,
          suggestedToday: !!workout.catalog?.recommendation?.deloadOrRestRecommended,
          completedIds: done,
          injuredMuscles: injuredMuscles,
        })
      : null;
  return (
    <WorkoutLayout
      title={session?.name ?? 'Workout'}
      subtitle={date}
      // On the AI plan the card's own header carries the phase; saying it twice is noise.
      detail={plan ? undefined : (session?.phaseDetail ?? session?.phase ?? undefined)}
      onBack={closeSession}
      backLabel="Back to sessions"
      actions={
        <IconButton
          icon="refresh"
          label="Refresh workout data"
          onPress={workout.signedIn ? preparation.refresh : undefined}
          busy={preparation.current.refreshing || preparation.action.busy}
        />
      }
      footer={
        session &&
        program &&
        (allDone ? (
          <AppText variant="label" tone="brand" style={{ textAlign: 'center' }}>
            ✓ Done for today
          </AppText>
        ) : (
          <>
            <StartWorkoutCard
              session={session}
              programId={program.id}
              openWorkout={openWorkout}
              inline
              actionLabel={plan?.start.label}
              options={preparation.options}
              disabled={startDisabled}
            />
            {plan?.link && (
              <AppButton
                variant="ghost"
                title={plan.link.label}
                busy={plan.link.busy}
                disabled={preparation.action.busy || plan.link.busy}
                onPress={() => {
                  preparation.chooseDeload(plan.link?.kind === 'deload');
                  breakChoice.change(plan.link?.kind === 'deload');
                }}
              />
            )}
          </>
        ))
      }
    >
      {!workout.signedIn ? (
        <SignInCard
          otherwise={
            <StateCard
              title="Connect your account"
              message="Sign in to load this session."
              action="Sign in"
              onAction={openAccount}
            />
          }
        />
      ) : !session ? (
        <StateCard
          title="Session unavailable"
          message="Refresh your program or return to sessions."
          action="Refresh"
          onAction={workout.refresh}
          loading={workout.refreshingManually}
        />
      ) : (
        <>
          {(workout.source === 'saved' || preparation.current.saved) && (
            <Badge label="Saved session" />
          )}
          {workout.notice && <Notice title="Program update" message={workout.notice} />}
          {preparation.current.error && (
            <Notice title="Session update" message={preparation.current.error} />
          )}
          {injuries.error && <Notice title="Injury records" message={injuries.error} />}
          {plan && (
            <PrescriptionControls
              preparation={preparation}
              model={plan}
              onSelect={setSelectedId}
            />
          )}
          {session.prescriptionPending && !plan && (
            <Notice
              title="Preparing your workout"
              message="Your AI workout is still being prepared. Starting asks for it, and uses your program as written if it can't be made."
            />
          )}
          {!plan && (
            <>
          <Stack direction="row" justify="space-between">
            <AppText variant="eyebrow" tone="muted">
              Today&apos;s exercises
            </AppText>
            {session.durationMinutes !== null && (
              <AppText
                variant="caption"
                tone="muted"
                accessibilityLabel={spokenDurations(`about ${formatSessionLength(session.durationMinutes)}`)}
              >
                ~{formatSessionLength(session.durationMinutes)}
              </AppText>
            )}
          </Stack>
          <SessionExerciseList
            exercises={session.exercises}
            completedIds={done}
            injuredMuscles={injuredMuscles}
            onSelect={(exercise) => setSelectedId(exercise.id)}
            trailing={(exercise) => (
              <LiftCoachMenu sessionExerciseId={exercise.id} name={exercise.name} />
            )}
          />
            </>
          )}
          <Sheet
            visible={!!selected}
            title={selected?.name ?? 'Exercise'}
            onClose={() => setSelectedId(null)}
          >
            {selected && (
              <>
                <ExercisePreviewCard
                  exercise={selected}
                  position={session.exercises.indexOf(selected) + 1}
                />
                {[
                  ...selected.muscles,
                  ...(selected.mainMuscles ?? []),
                  ...(selected.secondaryMuscles ?? []),
                ].some((muscle) => injuredMuscles.includes(normalizeMuscle(muscle))) && (
                  <Notice
                    title="Injury"
                    message="This exercise involves an injured muscle. You can choose a safe alternative from its preparation screen."
                  />
                )}
                {!!selected.preDeloadStyle?.length && (
                  <Stack>
                    <AppText variant="caption" tone="muted">
                      {selected.deloaded
                        ? 'A safety deload is applied to this exercise.'
                        : 'Full loads selected for this exercise.'}
                    </AppText>
                  </Stack>
                )}
                {!held && !!selected.preDeloadStyle?.length && (
                  <AppButton
                    variant="secondary"
                    title={
                      selected.deloaded
                        ? 'Use full loads for this exercise'
                        : 'Restore deload loads'
                    }
                    onPress={() => preparation.toggleRevert(selected.id)}
                  />
                )}
                <StartWorkoutCard
                  session={session}
                  programId={program!.id}
                  openWorkout={(id) => {
                    setSelectedId(null);
                    openWorkout(id);
                  }}
                  inline
                  launchExerciseId={selected.id}
                  actionLabel={
                    done.includes(selected.id) ? 'Re-log this exercise' : 'Start exercise'
                  }
                  options={preparation.options}
                  disabled={startDisabled}
                />
                <AppButton
                  title="Exercise history"
                  variant="surface"
                  onPress={() => setHistoryLift({ name: selected.name, id: selected.id })}
                />
              </>
            )}
          </Sheet>
          <Sheet
            visible={historyLift !== null}
            title={historyLift?.name ?? 'Exercise history'}
            onClose={() => setHistoryLift(null)}
          >
            {historyLift && (
              <ExerciseHistory name={historyLift.name} sessionExerciseId={historyLift.id} />
            )}
          </Sheet>
        </>
      )}
    </WorkoutLayout>
  );
}
