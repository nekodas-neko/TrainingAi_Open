import { View } from 'react-native';
import { plural } from '@trainingai/shared/format/plural';
import { Pressable } from '../../../shared/ui/Pressable';
import { slopTo } from '../../../shared/ui/touchSlop';
import { AppText, Icon, ProgressBar, Stack } from '../../../shared/ui';
import { useClock, formatDuration, targetCountdown } from '../../../shared/hooks/useClock';
import { useJournalSelector } from '../logging/WorkoutJournalProvider';
import { selectBusy, selectController } from '../logging/journal-selectors';
import { workoutFlow } from '../logging/flow';
import { readyTimer } from '../logging/ready-timer';
import { usePipSourceRect } from '../pip/usePipSourceRect';
import { activeElapsedMs, type WorkoutExercise, type WorkoutRecord } from '../logging/workout';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { RestRing } from './RestRing';
import { ASKING_RING } from '../logging/rest-layout';
import { restRingLabel } from '../logging/set-announcements';

/** Whether the exercises are under way: the warm-up and the review have nothing to pause (#3255). */
export function canPauseWorkout(workout: WorkoutRecord) {
  const stage = workoutFlow(workout).stage;
  // A pause already open can always be ended, wherever the workout was left.
  return (
    workout.status === 'active' &&
    (workout.pausedAt !== null || stage === 'exercise' || stage === 'summary')
  );
}

/**
 * The Total clock, which is also the pause control: tap it to freeze every clock, tap again to
 * resume (#3255). It counts the time the workout was under way, so a pause is not in it.
 */
export function SessionTimer({ workout }: { workout: WorkoutRecord }) {
  const { theme } = useTheme();
  const busy = useJournalSelector(selectBusy);
  const controller = useJournalSelector(selectController);
  const paused = workout.pausedAt !== null;
  const now = useClock(workout.status === 'active' && !paused);
  if (!workout.timers.workoutElapsed) {
    return null;
  }
  const elapsed = activeElapsedMs(workout, now) / 1000;
  const pausable = canPauseWorkout(workout);
  const tint = paused ? theme.status.warning : theme.colors.brand;
  const chip = (
    <View
      style={{
        backgroundColor: paused ? `${theme.status.warning}33` : theme.colors.brandSurface,
        borderRadius: theme.radii.control,
        paddingHorizontal: theme.spacing.sm,
        paddingVertical: theme.spacing.xs,
      }}
    >
      <Stack direction="row" align="center" gap="xs">
        <View>
          <AppText variant="micro" tone="muted">
            {paused ? 'Paused' : 'Total'}
          </AppText>
          <AppText variant="caption" style={{ color: tint }}>
            {formatDuration(elapsed)}
          </AppText>
        </View>
        {pausable && <Icon name={paused ? 'play' : 'pause'} color={tint} size={14} />}
      </Stack>
    </View>
  );
  if (!pausable) {
    return chip;
  }
  const chipHeight =
    (theme.typography.micro.lineHeight ?? 0) +
    (theme.typography.caption.lineHeight ?? 0) +
    theme.spacing.xs * 2;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={paused ? 'Resume workout' : 'Pause workout'}
      disabled={busy || !controller}
      // The chip is two text lines and its padding; the reach stays inside the 48 dp header row.
      hitSlop={{
        top: slopTo(theme.sizes.touchTarget, chipHeight),
        bottom: slopTo(theme.sizes.touchTarget, chipHeight),
        left: theme.spacing.xs,
        right: theme.spacing.xs,
      }}
      onPress={() => {
        void (paused
          ? controller?.resume(workout.id)
          : controller?.pause(workout.id));
      }}
    >
      {chip}
    </Pressable>
  );
}
/** The banner at the top of a paused workout, with how long it has been paused. */
export function PausedBanner({ workout }: { workout: WorkoutRecord }) {
  const { theme } = useTheme();
  const now = useClock(workout.pausedAt !== null);
  if (workout.pausedAt === null) {
    return null;
  }
  return (
    <View
      accessibilityRole="alert"
      style={{
        alignSelf: 'stretch',
        borderRadius: theme.radii.card,
        borderWidth: 1,
        borderColor: `${theme.status.warning}55`,
        backgroundColor: `${theme.status.warning}1f`,
        padding: theme.spacing.md,
      }}
    >
      <AppText variant="caption" style={{ color: theme.status.warning, fontWeight: '700' }}>
        Workout paused · {formatDuration(Math.max(0, (now - workout.pausedAt) / 1000))}
      </AppText>
      <AppText variant="finePrint" tone="muted">
        Clocks are stopped. Paused time isn’t counted.
      </AppText>
    </View>
  );
}
export function WarmupTimer({ workout }: { workout: WorkoutRecord }) {
  const { theme } = useTheme();
  const now = useClock(workout.timers.warmup);
  const elapsed = Math.max(0, (now - workout.startedAt) / 1000);
  const done = elapsed >= workout.warmupGoalSeconds;
  const countdown = targetCountdown(workout.warmupGoalSeconds, elapsed);
  if (!workout.timers.warmup) {
    return (
      <AppText variant="caption" tone="muted">
        Warm up at your own pace. Begin Exercises when you choose.
      </AppText>
    );
  }
  return (
    <Stack gap="xs">
      <Stack direction="row" justify="space-between">
        <AppText variant="micro" tone="brand">
          {done ? 'Warm-up guide elapsed · continue when ready' : 'WARM-UP GUIDE'}
        </AppText>
        <AppText
          variant="micro"
          tone="muted"
          accessibilityLabel={
            countdown.over
              ? `Warm-up guide over time by ${plural(countdown.seconds, 'second', 'seconds')}`
              : undefined
          }
          style={countdown.over ? { color: theme.status.warning } : undefined}
        >
          {countdown.text} · guide {formatDuration(workout.warmupGoalSeconds)}
        </AppText>
      </Stack>
      <ProgressBar
        value={elapsed / workout.warmupGoalSeconds}
        complete={done}
        color={countdown.over ? theme.status.warning : undefined}
      />
      <AppText variant="finePrint" tone="muted">
        {workout.warmupGoalSource === 'selected'
          ? 'Your selected timer duration.'
          : workout.warmupGoalSource === 'budget'
            ? '15% of your session time.'
            : 'Default 10-minute guide; no session time limit was chosen.'}{' '}
        The warm-up is done when you finish it, not when the time runs out. Change or hide this timer in Workout options.
      </AppText>
    </Stack>
  );
}
export function ReadyProgress({
  workout,
  exercise,
}: {
  workout: WorkoutRecord;
  exercise: WorkoutExercise;
}) {
  const { theme } = useTheme();
  const clock = useClock(
    workout.timers.setup && exercise.readyStartedAt !== null && workout.pausedAt === null,
  );
  const now = workout.pausedAt ?? clock;
  const timer = readyTimer(workout, exercise);
  if (!timer) {
    return null;
  }
  const elapsed = Math.max(0, (now - timer.startedAt) / 1000);
  const total = timer.seconds;
  const countdown = targetCountdown(total, elapsed);
  const warning = countdown.over ? { color: theme.status.warning } : undefined;
  return (
    <Stack gap="xs">
      <Stack direction="row" justify="space-between">
        <AppText variant="micro" tone="muted" style={warning}>
          {countdown.over ? 'Preparation · over time' : 'Preparation'}
        </AppText>
        <AppText
          variant="micro"
          tone="muted"
          accessibilityLabel={
            countdown.over
              ? `Preparation over time by ${plural(countdown.seconds, 'second', 'seconds')}`
              : undefined
          }
          style={warning}
        >
          {countdown.text}
        </AppText>
      </Stack>
      <ProgressBar
        value={elapsed / total}
        complete={elapsed >= total}
        color={countdown.over ? theme.status.warning : undefined}
      />
    </Stack>
  );
}
export function RestCard({
  workout,
  compact = false,
  controls = true,
  asking = false,
  onStartSet,
}: {
  workout: WorkoutRecord;
  compact?: boolean;
  // Off for the last set's rest on the exercise summary, which shows only the caption and ring,
  // as the current app's LastSetRestTimer does (#3111).
  controls?: boolean;
  /** #4155: the set is being asked about above, so the timer takes less height. */
  asking?: boolean;
  onStartSet?: () => void;
}) {
  const clock = useClock(workout.pausedAt === null);
  const source = usePipSourceRect();
  const paused = workout.pausedAt !== null;
  // Under a pause the rest stands where it was stopped; resuming moves its anchors on.
  const now = workout.pausedAt ?? clock;
  const { theme } = useTheme();
  if (!workout.rest) {
    return null;
  }
  const total = (workout.rest.endsAt - workout.rest.startedAt) / 1000;
  const remaining = Math.max(0, Math.ceil((workout.rest.endsAt - now) / 1000));
  const overtime = Math.max(0, Math.floor((now - workout.rest.endsAt) / 1000));
  const expired = now >= workout.rest.endsAt;
  if (compact) {
    return (
      <Stack gap="xs">
        <Stack direction="row" justify="space-between">
          <AppText variant="micro" tone="brand">
            LAST SET REST
          </AppText>
          <AppText variant="micro" tone="muted">
            {expired ? `+${formatDuration(overtime)}` : formatDuration(remaining)} /{' '}
            {formatDuration(total)}
          </AppText>
        </Stack>
        <ProgressBar
          value={expired ? 1 : total > 0 ? remaining / total : 0}
          color={expired ? theme.anatomy.injured : undefined}
        />
      </Stack>
    );
  }
  // Whole seconds since the rest began, as the current app's useElapsedSec counts them.
  const elapsed = Math.max(0, Math.floor((now - workout.rest.startedAt) / 1000));
  const ringOvertime = elapsed > total;
  const labelColor = paused
    ? theme.status.warning
    : ringOvertime
      ? theme.anatomy.injured
      : theme.colors.muted;
  const ring = (
    <View
      ref={source.ref}
      onLayout={source.onLayout}
      collapsable={false}
      style={{ opacity: paused ? 0.55 : 1 }}
    >
      <RestRing
        elapsedSec={elapsed}
        targetSec={total}
        size={asking ? ASKING_RING : undefined}
      />
    </View>
  );
  const startable = onStartSet && !paused;
  return (
    <Stack align="center" gap={asking ? 'sm' : 'md'}>
      {/* The current app's RestTimer and LastSetRestTimer: a muted label that turns red in
          overtime, the shared ring, and the hint in the label's colour at 60% (#3142). */}
      {!asking && (
        <AppText variant="eyebrow" style={{ color: labelColor, fontWeight: '700' }}>
          {paused ? 'REST · PAUSED' : ringOvertime ? 'OVERTIME' : onStartSet ? 'REST' : 'RESTING'}
        </AppText>
      )}
      {startable ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={restRingLabel(ringOvertime, total)}
          onPress={onStartSet}
        >
          {ring}
        </Pressable>
      ) : (
        ring
      )}
      {startable && (
        <AppText variant="caption" tone="muted" accessibilityLiveRegion="polite">
          {ringOvertime ? 'Rest complete · Tap to start' : 'Tap to start early'}
        </AppText>
      )}
      {controls && (
        <AppText variant="micro" tone="muted">
          Actual rest {formatDuration(Math.max(0, (now - workout.rest.startedAt) / 1000))} ·
          adjusted target {formatDuration(total)}
        </AppText>
      )}
    </Stack>
  );
}
