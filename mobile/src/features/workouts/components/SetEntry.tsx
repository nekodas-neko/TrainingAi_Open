import { feedback } from '../../../integrations/feedback/haptics';
import { useCallback, useState } from 'react';
import { AccessibilityInfo, View } from 'react-native';
import { effectiveRestSec } from '@trainingai/shared/workout/rest-target';
import {
  AppButton,
  Disclosure,
  NumberWheel,
  SegmentedControl,
  RepCounter,
  Stack,
} from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import type { WorkoutExercise, WorkoutRecord, WorkoutSet } from '../logging/workout';
import { useJournalSelector } from '../logging/WorkoutJournalProvider';
import { selectBusy, selectController } from '../logging/journal-selectors';
import { isAmrap, isUnloadedSet, weightStep } from '../logging/targets';
import { displayLoad, loadLabel, storedLoad } from '../logging/preferences';
import { setLoggedAnnouncement, setNotLoggedAnnouncement } from '../logging/set-announcements';
import { VoiceLogButton } from './VoiceLogButton';
import type { SettledPress } from './use-settled-press';
import { applyHeardSet } from '../voice/voice';
import { useVoiceEngine } from '../voice/useVoiceEngine';

export function SetEntry({
  workout,
  exercise,
  set,
  index,
  fill = false,
  voice = true,
}: {
  workout: WorkoutRecord;
  exercise: WorkoutExercise;
  set: WorkoutSet;
  index: number;
  fill?: boolean;
  /** Off for a set already recorded: a heard phrase would rewrite saved data with no undo. */
  voice?: boolean;
}) {
  const busy = useJournalSelector(selectBusy);
  const controller = useJournalSelector(selectController);
  const { theme, textScale } = useTheme();
  const voiceEngine = useVoiceEngine(voice);
  const [controlsLayout, setControlsLayout] = useState({ width: 0, height: 0 });
  const [assistanceHeight, setAssistanceHeight] = useState(0);
  const minimumRow = Math.max(
    theme.sizes.wheelRow,
    theme.typography.display.lineHeight! * textScale + theme.spacing.sm,
  );
  const bodyweight = exercise.exerciseType === 'bodyweight';
  const expanded = fill;
  const rowHeight = expanded
    ? Math.max(minimumRow, Math.floor((controlsLayout.height - theme.spacing.sm) / 3))
    : minimumRow;
  const columnWidth =
    controlsLayout.width > 0
      ? (controlsLayout.width - (bodyweight ? 0 : theme.spacing.md)) /
        (bodyweight ? 1 : 2)
      : undefined;
  const minimumHeight =
    minimumRow * 3 +
    theme.spacing.sm +
    (bodyweight ? assistanceHeight : theme.sizes.touchTarget + theme.spacing.xs * 2) +
    (voiceEngine
      ? theme.spacing.md +
        theme.sizes.touchTarget +
        theme.spacing.xs +
        theme.typography.caption.lineHeight! * textScale
      : 0) +
    theme.spacing.md;
  const columnStyle =
    columnWidth === undefined
      ? { flex: 1, flexBasis: 0, minWidth: 0 }
      : { width: columnWidth, flexShrink: 0, minWidth: 0 };

  const unit = exercise.weightUnit;
  // #4778: the store refuses edits to a logged set while an action saves, so its wheels hold
  // still too rather than show a number that was never kept. Open sets stay live.
  const locked = busy && set.completedAt !== null;
  const amrap = isAmrap(workout, exercise, index);
  const updateWeight = useCallback(
    (value: string) =>
      controller?.updateSet(
        workout.id,
        exercise.id,
        set.id,
        'weight',
        storedLoad(value, unit),
      ),
    [controller, workout.id, exercise.id, set.id, unit],
  );
  const updateReps = useCallback(
    (value: string) => controller?.updateSet(workout.id, exercise.id, set.id, 'reps', value),
    [controller, workout.id, exercise.id, set.id],
  );
  const step = unit === 'lb' ? 2.5 : weightStep(exercise.equipment);
  const applyVoice = useCallback(
    (heard: { weight?: number; reps?: number }) =>
      applyHeardSet(
        controller,
        { workoutId: workout.id, exerciseId: exercise.id, setId: set.id },
        heard,
        step,
        unit,
      ),
    [controller, step, unit, workout.id, exercise.id, set.id],
  );
  const units = (
    <SegmentedControl
      label="Weight display unit"
      options={[
        { label: 'kg', value: 'kg' },
        { label: 'lb', value: 'lb' },
      ]}
      value={unit}
      onChange={(value) => {
        if (!busy) {
          void controller?.setWeightUnit(workout.id, exercise.id, value);
        }
      }}
    />
  );
  const loadWheel = (label: string, min = 0) => (
    <NumberWheel
      key={unit}
      label={label}
      value={displayLoad(set.weight, unit)}
      onChange={updateWeight}
      step={step}
      min={unit === 'lb' ? (min < 0 ? -220 : 0) : min}
      max={unit === 'lb' ? 1102 : 500}
      disabled={locked}
      rowHeight={rowHeight}
      gesturePaddingStart={bodyweight ? 0 : theme.spacing.md}
      gesturePaddingEnd={bodyweight ? 0 : theme.spacing.xs}
    />
  );
  return (
    <Stack gap="md" style={expanded ? { flex: 1, minHeight: minimumHeight } : undefined}>
      {!bodyweight && units}
      <View
        style={
          expanded ? { flex: 1, minHeight: minimumRow * 3 + theme.spacing.sm } : undefined
        }
        onLayout={(event) => {
          const { width, height } = event.nativeEvent.layout;
          setControlsLayout((current) =>
            current.width === width && current.height === height
              ? current
              : { width, height },
          );
        }}
      >
        <Stack direction="row" align="flex-start" gap="md">
          {!bodyweight && (
            <View style={[columnStyle, { height: rowHeight * 3 }]}>
              {loadWheel(`Weight (${unit})`)}
            </View>
          )}
          <View style={columnStyle}>
            <RepCounter
              value={set.reps}
              onChange={updateReps}
              label={`Reps for ${exercise.name}, set ${index + 1}${amrap ? ', AMRAP' : ''}`}
              caption={amrap ? 'Reps (AMRAP)' : 'Reps'}
              disabled={locked}
              rowHeight={rowHeight}
            />
          </View>
        </Stack>
      </View>
      {bodyweight && (
        <View onLayout={(event) => setAssistanceHeight(event.nativeEvent.layout.height)}>
          <Disclosure
            title={
              Number(set.weight) === 0
                ? 'Add load / assistance'
                : `${Number(set.weight) > 0 ? '+' : ''}${loadLabel(set.weight, unit)} load / assistance`
            }
          >
            {units}
            {loadWheel(`Added / assisted load (${unit})`, -100)}
          </Disclosure>
        </View>
      )}
      {voiceEngine && (
        <VoiceLogButton
          engine={voiceEngine}
          onResult={applyVoice}
          disabled={busy}
          unloaded={isUnloadedSet(exercise, set)}
        />
      )}
    </Stack>
  );
}
export function SetActions({
  workout,
  exercise,
  set,
  index,
  settled,
}: {
  workout: WorkoutRecord;
  exercise: WorkoutExercise;
  set: WorkoutSet;
  index: number;
  /** The footer's guard against a second tap on a button that has just changed. */
  settled: SettledPress;
}) {
  const busy = useJournalSelector(selectBusy);
  const controller = useJournalSelector(selectController);
  const running = workout.runningSet?.setId === set.id;
  return (
    <AppButton
      title={running ? `Log set ${index + 1}` : `Start set ${index + 1}`}
      disabled={busy || (!!workout.runningSet && !running)}
      onPress={settled(() => {
        void (
          running
            ? controller?.recordSet(workout.id, exercise.id, set.id)
            : controller?.startSet(workout.id, exercise.id, set.id)
        )?.then((saved) => {
          if (!running) return;
          if (saved) {
            feedback('success');
            // After the save resolved, with the same rest the store started (90 s unless the plan sets one).
            AccessibilityInfo.announceForAccessibility(
              setLoggedAnnouncement(index + 1, effectiveRestSec(set.planned?.restSeconds ?? 0)),
            );
          } else {
            AccessibilityInfo.announceForAccessibility(setNotLoggedAnnouncement(index + 1));
          }
        });
      })}
    />
  );
}
