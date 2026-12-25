import { CONFIRMATION_COPY, type ConfirmationKind } from '../logging/confirmation-copy';
import { lastSetsLine, oneRmLine, setsRemain, skipExerciseMessage, skipGoesTo } from '../logging/logger-copy';
import { plural } from '@trainingai/shared/format/plural';
import { formatDateDisplay } from '@trainingai/shared/date-utils';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import {
  barShareOfOneRm,
  calc1RM,
  displayOneRm,
  oneRmLabel,
  oneRmText,
} from '@trainingai/shared/1rm';
import {
  AppButton,
  AppText,
  Badge,
  Card,
  ConfirmationCard,
  IconButton,
  MuscleMap,
  NumericStepper,
  Sheet,
  Stack,
} from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useJournalSelector } from '../logging/WorkoutJournalProvider';
import {
  selectBusy,
  selectController,
  selectSaveStatus,
} from '../logging/journal-selectors';
import { workoutFlow } from '../logging/flow';
import { workoutBack } from '../logging/back';
import { isNoProgram, recordedSets, type WorkoutRecord } from '../logging/workout';
import { SetEntry, SetActions } from '../components/SetEntry';
import { useSettledPress } from '../components/use-settled-press';
import { PausedBanner, RestCard, canPauseWorkout } from '../components/WorkoutClocks';
import { PipHeartRate } from '../components/PipHeartRate';
import { LiveHrCard } from '../components/LiveHrCard';
import { useWorkoutPip } from '../pip/usePictureInPicture';
import { inPictureInPicture } from '../../../integrations/feedback/beep';
import { pipAccent } from '../pip/pip-accent';
import { usePipSourceRect } from '../pip/usePipSourceRect';
import { useOnScreen } from '../pip/useOnScreen';
import { useCovered } from '../../../shared/ui/covers';
import { restSpacing } from '../logging/rest-layout';
import { useSeenInView } from '../components/use-seen-in-view';
import {
  restEffortCopy,
  restEffortQuestion,
  tappedSetEffort,
  unseenEffortQuestions,
  workoutAsksEffort,
} from '../logging/effort';
import { EffortQuestion } from '../components/EffortQuestion';
import { useWorkoutResource } from '../data/WorkoutDataProvider';
import { hrProfileSpec } from '../../health/data/models';
import { WorkoutSaveNotice } from '../components/WorkoutSaveNotice';
import { RestAlertLine } from '../components/RestAlertLine';
import { ExerciseReady } from '../components/ExerciseReady';
import { LoadSuggestion } from '../components/LoadSuggestion';
import { ExerciseSummary } from '../components/ExerciseSummary';
import { exerciseResult, newPersonalRecord } from '../logging/summary';
import { PersonalRecordBadge } from '../components/PersonalRecordBadge';
import { feedback } from '../../../integrations/feedback/haptics';
import { WarmupContent } from '../components/WarmupContent';
import { WorkoutLayout } from '../components/WorkoutLayout';
import { SetRecapGrid } from '../components/SetRecapGrid';
import { WorkoutSessionHub } from '../components/WorkoutSessionHub';
import { EmptyWorkoutHub } from '../components/EmptyWorkoutHub';
import { WorkoutTimerControls } from '../components/WorkoutTimerOptions';
import { ExerciseDetails } from '../components/ExerciseDetails';
import { ExerciseHistory } from '../components/ExerciseHistory';
import { InjuryControls } from '../components/InjuryControls';
import { oneRmTextIn } from '../logging/preferences';

type WorkoutPanel =
  | ConfirmationKind
  | 'options'
  | 'timers'
  | 'calculator'
  | 'edit'
  | 'muscles'
  | 'details'
  | 'history';

// The one place the screen shows the save status: it waits for a save before it minimizes.
function MinimizeButton({ busy, onPress }: { busy: boolean; onPress: () => void }) {
  const saveStatus = useJournalSelector(selectSaveStatus);
  return (
    <AppButton
      title="Minimize workout"
      variant="surface"
      disabled={saveStatus !== 'saved' || busy}
      onPress={onPress}
    />
  );
}

export function GuidedWorkoutScreen({
  workout,
  closeWorkout,
}: {
  workout: WorkoutRecord;
  closeWorkout: () => void;
}) {
  // Only the open workout (a prop) and `busy` are read here; the save status has its own leaf, so
  // a status publish no longer re-renders the whole screen (#4952).
  const controller = useJournalSelector(selectController)!;
  const busy = useJournalSelector(selectBusy);
  const { theme, brand, customHue } = useTheme();
  const pip = useWorkoutPip(
    workout,
    controller,
    pipAccent(brand, customHue),
    inPictureInPicture,
  );
  const setSource = usePipSourceRect();
  // #3745: a rest card's question counts as asked only once it is on screen, not while the app
  // sits in the window, which asks about one exercise of a superset.
  const onScreen = useOnScreen();
  // A question behind a sheet or dialog was not seen.
  const covered = useCovered();
  const unseenEffort = unseenEffortQuestions(workout).join(',');
  useEffect(() => {
    if (onScreen && !covered && unseenEffort) {
      void controller.showEffort(workout.id, unseenEffort.split(','));
    }
  }, [controller, covered, onScreen, unseenEffort, workout.id]);
  // #4155: the same for the set a rest between sets asks about.
  const asked = restEffortQuestion(workout);
  const askedExerciseId = asked?.exercise.id;
  const unseenSet = asked && !asked.set.effortShown ? asked.set.id : null;
  const askedCopy = asked && restEffortCopy(asked.exercise, asked.set);
  const pageBody = useRef<View>(null);
  const questionButtons = useRef<View>(null);
  // Read once for the screen, not per rest, as the current app does for its Live HR card (RV-64).
  const hrProfile = useWorkoutResource(hrProfileSpec).data;
  const zoneProfile =
    hrProfile?.maxHr != null && hrProfile.restingHr != null
      ? { maxHr: hrProfile.maxHr, restingHr: hrProfile.restingHr }
      : null;
  const [panel, setPanel] = useState<WorkoutPanel | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const lastPanel = useRef<WorkoutPanel>('options');
  const pendingNavigation = useRef<(() => void) | null>(null);
  if (panel !== null) {
    lastPanel.current = panel;
  }
  const shownPanel = panel ?? lastPanel.current;
  // A set counts as asked only once its buttons were in view, with nothing over them.
  useSeenInView(
    questionButtons,
    pageBody,
    theme.spacing.md,
    onScreen && !covered ? unseenSet : null,
    () => {
      if (askedExerciseId && unseenSet) {
        void controller.showSetEffort(workout.id, askedExerciseId, unseenSet);
      }
    },
    workout,
  );
  const confirmation = ['finish', 'discard', 'leave', 'skip'].includes(shownPanel)
    ? (shownPanel as ConfirmationKind)
    : null;
  function openEdit(id: string) {
    setEditing(id);
    setPanel('edit');
  }
  function afterDismiss(action: () => void) {
    if (pendingNavigation.current) {
      return;
    }
    pendingNavigation.current = action;
    setPanel(null);
  }
  const [calcWeight, setCalcWeight] = useState('60');
  const [calcReps, setCalcReps] = useState('8');
  // #5102: an empty workout has a list you add to, and no order to move through.
  const free = isNoProgram(workout);
  const flow = workoutFlow(workout);
  const index = workout.exercises.findIndex(
    (exercise) => exercise.id === flow.exerciseId,
  );
  const exercise = workout.exercises[index];
  const visibleExercises = workout.exercises.filter(
    (exercise) => !exercise.retired && !exercise.relogOf,
  );
  const visibleIndex = visibleExercises.findIndex(
    (item) => item.id === (exercise.relogOf ?? exercise.id),
  );
  const setIndex = exercise.sets.findIndex((set) => set.completedAt === null);
  const set = workout.runningSet
    ? exercise.sets.find((set) => set.id === workout.runningSet!.setId)
    : exercise.sets[setIndex];
  const resting = flow.stage === 'exercise' && !!workout.rest && !workout.runningSet;
  // #3671: the summary says "New Personal Record!" and buzzes once, as the current app does.
  const summaryRecord = flow.stage === 'summary' && newPersonalRecord(workout, exercise);
  useEffect(() => {
    if (summaryRecord) feedback('success', true);
  }, [exercise.id, summaryRecord]);
  const ready =
    flow.stage === 'exercise' &&
    setIndex === 0 &&
    !workout.runningSet &&
    !workout.rest &&
    !exercise.sets.some((set) => set.startedAt !== null || set.completedAt !== null);
  const muscleAssignments = useMemo(() => {
    const sources =
      flow.stage === 'review' || flow.stage === 'warmup'
        ? workout.exercises.filter((x) => !x.retired && !x.relogOf)
        : [exercise];
    const roles = new Map<string, 'main' | 'secondary'>();
    for (const source of sources) {
      for (const muscle of source.secondaryMuscles) {
        if (!roles.has(muscle)) {
          roles.set(muscle, 'secondary');
        }
      }
      for (const muscle of source.mainMuscles.length
        ? source.mainMuscles
        : source.muscles) {
        roles.set(muscle, 'main');
      }
    }
    return [...roles].map(([muscle, role]) => ({ muscle, role }));
  }, [workout.exercises, exercise, flow.stage]);
  const count = recordedSets(workout).length;
  const nextExercise = workout.exercises
    .slice(index + 1)
    .find((exercise) => !exercise.retired && !exercise.relogOf && !exercise.skipped);
  const last = !nextExercise;
  const editSet = exercise.sets.find((set) => set.id === editing);
  async function next() {
    if (free || workout.soloExerciseId) {
      await controller.showSession(workout.id);
    } else if (last) {
      await controller.finish(workout.id);
    } else {
      await controller.advanceExercise(workout.id);
    }
  }
  function goBack(source: 'header' | 'system') {
    const action = free ? 'session' : workoutBack(flow.stage, ready, source, last);
    if (action === 'next') {
      void next();
    } else if (action === 'session') {
      void controller.showSession(workout.id);
    } else {
      setPanel('leave');
    }
  }
  async function confirm(decision: ConfirmationKind) {
    let saved = false;
    if (decision === 'discard') {
      saved = await controller.discard(workout.id);
      if (saved) {
        closeWorkout();
      }
    } else if (decision === 'finish') {
      saved = await controller.finish(workout.id);
    } else if (decision === 'skip') {
      // Skipping the last exercise lands on the session hub, where Finish is a choice (#4070).
      saved = await controller.skipExercise(workout.id);
    } else if (flow.stage === 'review') {
      closeWorkout();
      saved = true;
    } else {
      saved = await controller.showSession(workout.id);
    }
    if (!saved) {
      setPanel(decision);
    }
  }
  const paused = workout.pausedAt !== null;
  // The footer's buttons take each other's place, so all of them wait a moment after a change.
  const settled = useSettledPress(
    [paused, flow.stage, exercise.id, set?.id, !!workout.runningSet, last].join('|'),
  );
  const action = paused ? (
    <AppButton
      title="Resume"
      icon="play"
      variant="warning"
      busy={busy}
      onPress={settled(() => {
        void controller.resume(workout.id);
      })}
    />
  ) : flow.stage === 'summary' ? (
      <AppButton
        title={
          free || workout.soloExerciseId
            ? 'Back to session'
            : last
              ? 'Complete workout'
              : 'Next exercise'
        }
        busy={busy}
        onPress={settled(() => {
          void next();
        })}
      />
    ) : (
      <Stack direction="row" gap="md">
        {free ? (
          <AppButton
            title="All lifts"
            icon="back"
            variant="surface"
            disabled={busy}
            onPress={settled(() => {
              void controller.showSession(workout.id);
            })}
          />
        ) : (
          <AppButton
            title="Skip exercise"
            icon="skip"
            variant="surface"
            accessibilityLabel={`Skip ${exercise.name}`}
            disabled={busy}
            onPress={settled(() => setPanel('skip'))}
          />
        )}
        <View style={{ flex: 1 }}>
          {set ? (
            <SetActions
              workout={workout}
              exercise={exercise}
              set={set}
              index={exercise.sets.indexOf(set)}
              settled={settled}
            />
          ) : null}
        </View>
      </Stack>
    );
  // In an empty workout nothing is skipped: leaving the lift goes back to the list.
  function skip() {
    if (free) void controller.showSession(workout.id);
    else setPanel('skip');
  }
  let screen: ReactNode;
  if (flow.stage === 'review' && free) {
    screen = (
      <EmptyWorkoutHub
        workout={workout}
        onLeave={() => setPanel('leave')}
        onOptions={() => setPanel('options')}
        onMinimize={closeWorkout}
      />
    );
  } else if (flow.stage === 'review') {
    screen = (
      <WorkoutSessionHub
        workout={workout}
        onLeave={() => setPanel('leave')}
        onFinish={() => {
          void controller.finish(workout.id);
        }}
        onOptions={() => setPanel('options')}
        onMinimize={closeWorkout}
      />
    );
  } else {
    screen = (
      <WorkoutLayout
        title={flow.stage === 'summary' ? exercise.name : workout.sessionName}
        subtitleNode={summaryRecord ? <PersonalRecordBadge /> : undefined}
        subtitle={
          flow.stage === 'summary'
            ? 'Set summary'
            : flow.stage === 'warmup'
              ? 'Warm up'
              : `${(workout.phaseDetail ?? workout.phase) ? `${workout.phaseDetail ?? workout.phase} · ` : ''}${workout.soloExerciseId ? 'Solo' : `Ex ${visibleIndex + 1}/${visibleExercises.length}`}`
        }
        workout={workout}
        fillBottom={flow.stage === 'exercise' && !ready && !resting}
        bodyRef={pageBody}
        onBack={() => goBack('header')}
        onSystemBack={() => goBack('system')}
        backIcon={flow.stage === 'summary' && !last && !free ? 'forward' : 'back'}
        backLabel={
          flow.stage === 'summary' && !last && !free
            ? 'Continue to next exercise'
            : 'Back to session'
        }
        actions={
          <Stack direction="row" gap="sm">
            <IconButton
              icon="more"
              label="Workout options"
              onPress={() => setPanel('options')}
            />
            <IconButton icon="down" label="Minimize workout" onPress={closeWorkout} />
          </Stack>
        }
        footer={
          flow.stage === 'warmup' ? (
            <AppButton
              title="Begin exercises"
              icon="workout"
              busy={busy}
              onPress={settled(() => {
                void controller.beginExercises(workout.id);
              })}
            />
          ) : (
            action
          )
        }
      >
        <WorkoutSaveNotice />
        <RestAlertLine />
        <PausedBanner workout={workout} />
        {workout.fromSavedPlan && !asked && <Badge label="Saved session" />}
        {flow.stage === 'warmup' ? (
          <WarmupContent workout={workout} />
        ) : flow.stage === 'summary' ? (
          <ExerciseSummary
            workout={workout}
            exercise={exercise}
            next={nextExercise}
            onEdit={openEdit}
            busy={busy}
            onEffort={(exerciseId, value) => {
              void controller.answerEffort(workout.id, exerciseId, value);
            }}
          />
        ) : ready && set ? (
          <>
            <Stack direction="row" justify="space-between">
              <AppText variant="eyebrow" tone="muted">
                Exercise {visibleIndex + 1} of {visibleExercises.length}
              </AppText>
            </Stack>
            <ExerciseReady
              workout={workout}
              exercise={exercise}
              set={set}
              onSkip={skip}
              onDetails={() => setPanel('details')}
            />
          </>
        ) : (
          <>
            <Stack direction="row" align="center" gap="sm">
              <View style={{ flex: 1, minWidth: 0 }}>
                <AppText variant="pageTitle" numberOfLines={asked ? 1 : undefined}>
                  {exercise.name}
                </AppText>
                {exercise.lastDate && exercise.lastReps.length > 0 && (
                  <AppText variant="caption" tone="muted">
                    {lastSetsLine(exercise, formatDateDisplay(exercise.lastDate, 'short'))}
                  </AppText>
                )}
                <AppText variant="caption" tone="brand">
                  {oneRmLine(
                    `${oneRmLabel(exercise.exerciseType)}: ${
                      oneRmTextIn(exercise.estimated1rm, exercise.exerciseType, exercise.weightUnit) ?? 'Unavailable'
                    }`,
                    exercise.exerciseType === 'weighted' && set
                      ? barShareOfOneRm(Number(set.weight), exercise.estimated1rm)
                      : null,
                  )}
                </AppText>
              </View>
              <IconButton
                icon="info"
                label="Exercise details"
                onPress={() => setPanel('details')}
              />
            </Stack>
            <InjuryControls
              workout={workout}
              exercise={exercise}
              compact
              onSkip={skip}
            />
            <SetRecapGrid
              exercise={exercise}
              currentId={set?.id}
              running={!!workout.runningSet}
              asking={!!asked}
              onEdit={openEdit}
            />
            {set && !asked && <LoadSuggestion workout={workout} exercise={exercise} set={set} />}
            <View
              style={{
                ...(asked ? { flexGrow: 1 } : { flex: 1 }),
                justifyContent: resting && !asked ? 'center' : 'flex-start',
                gap: asked ? theme.spacing[restSpacing.askingGap] : theme.spacing.md,
              }}
            >
              {resting ? (
                <>
                  {/* #4155: the question, the next set, then the timer, so that both the three
                      buttons and the timer are above the fold. */}
                  {asked && askedCopy && (
                    <Card style={{ padding: theme.spacing[restSpacing.cardPadding] }}>
                      <EffortQuestion
                        title={askedCopy.title}
                        note={askedCopy.note}
                        buttonsRef={questionButtons}
                        value={tappedSetEffort(asked.exercise, asked.set)}
                        disabled={false}
                        onAnswer={(value) => {
                          void controller.answerSetEffort(
                            workout.id,
                            asked.exercise.id,
                            asked.set.id,
                            value,
                          );
                        }}
                      />
                    </Card>
                  )}
                  <AppText variant="label" style={{ textAlign: 'center' }}>
                    Next: {exercise.name}, set {set ? exercise.sets.indexOf(set) + 1 : ''}
                  </AppText>
                  <RestCard
                    workout={workout}
                    asking={!!asked}
                    onStartSet={
                      set
                        ? () => {
                            void controller.startSet(workout.id, exercise.id, set.id);
                          }
                        : undefined
                    }
                  />
                  {set && asked && (
                    <LoadSuggestion workout={workout} exercise={exercise} set={set} />
                  )}
                  <LiveHrCard sinceMs={workout.rest?.startedAt ?? null} profile={zoneProfile} />
                  {exercise.exerciseType !== 'bodyweight' &&
                    oneRmText(exerciseResult(workout, exercise).estimate, exercise.exerciseType) !==
                      null && (
                      <AppText
                        variant="caption"
                        tone="brand"
                        style={{ textAlign: 'center' }}
                      >
                        Live 1RM ·{' '}
                        {oneRmTextIn(
                          exerciseResult(workout, exercise).estimate,
                          exercise.exerciseType,
                          exercise.weightUnit,
                        )}
                      </AppText>
                    )}
                </>
              ) : set ? (
                <View
                  ref={setSource.ref}
                  onLayout={setSource.onLayout}
                  collapsable={false}
                  style={{ flex: 1 }}
                >
                  <Card tone="brand" style={{ flex: 1, padding: theme.spacing.md }}>
                    <SetEntry
                      fill
                      workout={workout}
                      exercise={exercise}
                      set={set}
                      index={exercise.sets.indexOf(set)}
                    />
                  </Card>
                </View>
              ) : null}
            </View>
          </>
        )}
      </WorkoutLayout>
    );
  }
  const sheetTitle = confirmation
    ? CONFIRMATION_COPY[confirmation].title
    : {
        options: 'Workout options',
        timers: 'Workout timers',
        calculator: '1RM calculator',
        edit: `Edit set ${exercise.sets.findIndex((x) => x.id === editing) + 1}`,
        muscles: 'Muscles worked',
        details: exercise.name,
        history: `${exercise.name} history`,
      }[shownPanel as Exclude<WorkoutPanel, ConfirmationKind>];
  return (
    <>
      {screen}
      <PipHeartRate reporter={pip} profile={zoneProfile} />
      <Sheet
        visible={panel !== null}
        title={sheetTitle}
        onClose={() => setPanel(null)}
        onDismiss={() => {
          const action = pendingNavigation.current;
          pendingNavigation.current = null;
          action?.();
        }}
        actions={
          !confirmation && shownPanel !== 'options' ? (
            <IconButton
              icon="back"
              label="Back to workout options"
              onPress={() => setPanel('options')}
            />
          ) : undefined
        }
      >
        {confirmation ? (
          <>
            <WorkoutSaveNotice />
            <ConfirmationCard
              message={
                confirmation === 'discard'
                  ? 'This workout cannot be resumed once discarded, and it will not upload.'
                  : confirmation === 'skip'
                    ? skipExerciseMessage(exercise.name, skipGoesTo(workout))
                    : confirmation === 'finish'
                    ? `${plural(count, 'set', 'sets')} recorded. Your logged sets are saved and the workout ends.`
                    : 'Your recorded progress stays saved on this phone.'
              }
              confirmLabel={CONFIRMATION_COPY[confirmation].confirmLabel}
              danger={confirmation === 'discard'}
              busy={busy}
              onConfirm={() =>
                afterDismiss(() => {
                  void confirm(confirmation);
                })
              }
              onCancel={() => setPanel(null)}
            />
          </>
        ) : shownPanel === 'options' ? (
          <>
            <AppButton
              title="Muscles worked"
              icon="muscles"
              variant="surface"
              onPress={() => setPanel('muscles')}
            />
            {flow.stage !== 'review' && flow.stage !== 'warmup' && (
              <AppButton
                title="Exercise details"
                icon="info"
                variant="surface"
                onPress={() => setPanel('details')}
              />
            )}
            {canPauseWorkout(workout) && (
              <AppButton
                title={paused ? 'Resume workout' : 'Pause workout'}
                icon={paused ? 'play' : 'pause'}
                variant="surface"
                busy={busy}
                onPress={() => {
                  void (paused ? controller.resume(workout.id) : controller.pause(workout.id));
                  setPanel(null);
                }}
              />
            )}
            <AppButton
              title="Timer preferences"
              variant="surface"
              onPress={() => setPanel('timers')}
            />
            <MinimizeButton busy={busy} onPress={() => afterDismiss(closeWorkout)} />
            <AppButton
              title="Finish early"
              variant={setsRemain(workout) ? 'surface' : 'primary'}
              // With no plan there is nothing to be early for (#5102).
              {...(free && { title: 'Finish workout' })}
              disabled={count === 0 || !!workout.runningSet}
              onPress={() => setPanel('finish')}
            />
            <AppButton
              title="Discard workout"
              variant="danger"
              onPress={() => setPanel('discard')}
            />
          </>
        ) : shownPanel === 'timers' ? (
          <WorkoutTimerControls workout={workout} onClose={() => setPanel(null)} />
        ) : shownPanel === 'details' ? (
          <ExerciseDetails
            workout={workout}
            exercise={exercise}
            set={set}
            onAdjust={() => {
              if (set) {
                openEdit(set.id);
              }
            }}
            onHistory={() => setPanel('history')}
            onCalculator={() => {
              setCalcWeight(set?.weight ?? '60');
              setCalcReps(set?.reps ?? '8');
              setPanel('calculator');
            }}
          />
        ) : shownPanel === 'history' ? (
          <ExerciseHistory name={exercise.name} sessionExerciseId={exercise.relogOf ?? exercise.id} />
        ) : shownPanel === 'muscles' ? (
          <>
            <AppText variant="heading">
              {flow.stage === 'review' || flow.stage === 'warmup'
                ? workout.sessionName
                : exercise.name}
            </AppText>
            <View style={{ height: theme.sizes.timerRing * 2 }}>
              <MuscleMap assignments={muscleAssignments} />
            </View>
            <Stack direction="row" wrap gap="xs">
              {muscleAssignments.map((x) => (
                <Badge
                  key={x.muscle}
                  label={`${x.muscle} (${x.role === 'main' ? 'primary' : 'secondary'})`}
                  tone={x.role === 'main' ? 'brand' : 'activity'}
                />
              ))}
            </Stack>
          </>
        ) : shownPanel === 'edit' && editSet ? (
          <>
            <SetEntry
              voice={false}
              workout={workout}
              exercise={exercise}
              set={editSet}
              index={exercise.sets.indexOf(editSet)}
            />
            {/* #4155: a logged set can be answered or changed until its lift is done. */}
            {workoutAsksEffort(workout) &&
              editSet.completedAt !== null &&
              exercise.sets.some((x) => x.completedAt === null) && (
                <EffortQuestion
                  value={tappedSetEffort(exercise, editSet)}
                  disabled={false}
                  onAnswer={(value) => {
                    void controller.answerSetEffort(workout.id, exercise.id, editSet.id, value);
                  }}
                />
              )}
          </>
        ) : shownPanel === 'calculator' ? (
          <>
            <NumericStepper
              label="Weight (kg)"
              value={calcWeight}
              onChange={setCalcWeight}
              max={500}
              step={2.5}
            />
            <NumericStepper
              label="Reps"
              value={calcReps}
              onChange={setCalcReps}
              min={1}
              max={30}
            />
            <AppText variant="heading" tone="brand">
              Estimated 1RM ·{' '}
              {Number(calcWeight) > 0 && Number(calcReps) > 0
                ? displayOneRm(calc1RM(Number(calcWeight), Number(calcReps)), 'weighted')
                    .text
                : '—'}
            </AppText>
          </>
        ) : null}
      </Sheet>
    </>
  );
}
