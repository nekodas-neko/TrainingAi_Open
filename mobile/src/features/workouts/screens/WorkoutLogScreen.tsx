import { plural } from '@trainingai/shared/format/plural';
import { formatVolumeKg } from '@trainingai/shared/format/number';
import { useEffect, useRef } from 'react';
import { feedback } from '../../../integrations/feedback/haptics';
import { Share, View } from 'react-native';
import {
  AppButton,
  AppText,
  Badge,
  Card,
  Grid,
  Icon,
  Notice,
  PageLayout,
  Stack,
  StateCard,
} from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { formatDuration } from '../../../shared/hooks/useClock';
import { useWorkoutJournal } from '../logging/WorkoutJournalProvider';
import { WorkoutSaveNotice } from '../components/WorkoutSaveNotice';
import { GuidedWorkoutScreen } from './GuidedWorkoutScreen';
import {
  personalRecordNames,
  personalRecordShareTexts,
  personalRecordsLine,
  workoutResult,
  workoutShareLiftLines,
} from '../logging/summary';
import { PersonalRecords } from '../components/PersonalRecords';
import { activeElapsedMs } from '../logging/workout';
import { WorkoutLayout } from '../components/WorkoutLayout';
import { PlanProgressCard } from '../../health/components/PlanProgressCard';
import { RecapCard } from '../components/RecapCard';
import { localRecap } from '../logging/local-recap';
import { useLatestBodyweightKg } from '../../health/data/HealthDataProvider';
import { NextPrescription } from '../components/NextPrescription';
import { RecapLifts } from '../components/RecapLifts';
import { useCoachLaunch } from '../../coach/CoachProvider';
import { WorkoutTiming } from '../components/WorkoutTiming';
import { WorkoutHrRecovery } from '../components/WorkoutHrRecovery';
import { WorkoutEnergy } from '../components/WorkoutEnergy';
import { useTrainingKeepAwake } from '../../platform/useTrainingKeepAwake';
import { useWorkoutXp } from '../../rewards/data/useRewards';
import { WorkoutXp } from '../../rewards/components/WorkoutXp';
import { WorkoutCalendarAction } from '../../platform/components/WorkoutCalendarAction';
import { StaleWorkoutCard, useStaleWorkout } from '../components/StaleWorkoutCard';

export function WorkoutLogScreen({
  openCoach,
  openPlanProgress,
  workoutId,
  openAccount,
  closeWorkout,
  minimizeWorkout,
}: {
  openCoach?: () => void;
  openPlanProgress?: () => void;
  workoutId: string | null;
  openAccount: () => void;
  closeWorkout: () => void;
  minimizeWorkout: () => void;
}) {
  const journal = useWorkoutJournal();
  const bodyweightKg = useLatestBodyweightKg();
  const { theme } = useTheme();
  const launchCoach = useCoachLaunch();
  const workout = journal.data.workouts.find((workout) => workout.id === workoutId);
  const xp = useWorkoutXp(workout);
  const stale = useStaleWorkout(workout);
  useTrainingKeepAwake(workout?.status === 'active');
  const previousStatus = useRef({ id: workoutId, status: workout?.status });
  useEffect(() => {
    if (
      previousStatus.current.id === workoutId &&
      previousStatus.current.status === 'active' &&
      workout?.status === 'completed'
    )
      feedback('success');
    previousStatus.current = { id: workoutId, status: workout?.status };
  }, [workoutId, workout?.status]);
  if (journal.controller && journal.ready && workout?.status === 'active' && stale) {
    // #3664: whatever opened it (the Home card, the active-workout bar), a days-old workout is
    // offered to save or discard, never resumed into today.
    return (
      <WorkoutLayout title="Workout" onBack={closeWorkout}>
        <StaleWorkoutCard
          workout={workout}
          onResolved={(outcome) => {
            if (outcome === 'discarded') {
              closeWorkout();
            }
          }}
        />
        <WorkoutSaveNotice />
      </WorkoutLayout>
    );
  }
  if (journal.controller && journal.ready && workout?.status === 'active') {
    return (
      <GuidedWorkoutScreen
        key={workout.id}
        workout={workout}
        closeWorkout={() => {
          if (journal.busy) {
            return;
          }
          void (async () => {
            if (journal.saveStatus !== 'saved') {
              await journal.controller?.retrySave();
            }
            if (journal.controller?.getSnapshot().saveStatus === 'saved') {
              minimizeWorkout();
            }
          })();
        }}
      />
    );
  }
  if (
    !journal.controller ||
    !journal.ready ||
    !workout ||
    workout.status === 'discarded'
  ) {
    return (
      <WorkoutLayout title="Workout" onBack={closeWorkout}>
        {!journal.controller ? (
          <StateCard
            title="Connect your account"
            message="Sign in to resume your saved workout."
            action="Sign in"
            onAction={openAccount}
          />
        ) : !journal.ready ? (
          <StateCard
            title="Saved workouts"
            message={journal.message ?? 'Opening saved progress…'}
            loading={journal.busy}
            action={journal.busy ? undefined : 'Retry loading'}
            onAction={() => {
              void journal.controller?.initialize();
            }}
          />
        ) : (
          <StateCard
            title="Workout unavailable"
            message="Go back to choose or resume a workout for this account."
            action="Back to Workout"
            onAction={closeWorkout}
          />
        )}
      </WorkoutLayout>
    );
  }
  const result = workoutResult(workout, bodyweightKg);
  const duration = formatDuration(activeElapsedMs(workout, workout.completedAt!) / 1000);
  // #3671: the records this session set, and the share line the current app adds for them.
  const records = personalRecordNames(workout);
  const shareWorkout = () => {
    void Share.share({
      message: [
        `Workout complete! ${workout.sessionName} · ${plural(result.exercises, 'exercise', 'exercises')} · ${plural(result.sets, 'set', 'sets')} · ${duration} · ${Math.round(result.loadVolume)} kg volume`,
        ...workoutShareLiftLines(workout, journal.data.preferences.units),
        personalRecordsLine(records),
      ]
        .filter(Boolean)
        .join('\n'),
    });
  };
  const stats = [
    {
      label: 'Exercises',
      value: `${result.exercises}/${workout.exercises.filter((exercise) => !exercise.retired && !exercise.relogOf).length}`,
    },
    { label: 'Total time', value: duration },
    { label: 'Sets', value: String(result.sets) },
    { label: 'Volume', value: formatVolumeKg(result.loadVolume) },
  ];
  return (
    <PageLayout
      title="Workout complete"
      onBack={closeWorkout}
      hideHeader
      scroll
      contentStyle={{
        alignItems: 'center',
        gap: theme.spacing.xl,
        paddingTop: theme.spacing.xxl,
      }}
    >
      <View
        style={{
          width: theme.sizes.demonstration * 1.5,
          height: theme.sizes.demonstration * 1.5,
          borderRadius: theme.radii.pill,
          backgroundColor: theme.colors.brandSurface,
          borderWidth: 1,
          borderColor: theme.colors.brandBorder,
          justifyContent: 'center',
          alignItems: 'center',
        }}
      >
        <Icon name="check" size={theme.sizes.button} tone="brand" />
      </View>
      <AppText variant="title" style={{ textAlign: 'center' }}>
        You crushed it!
      </AppText>
      <AppText variant="caption" tone="muted">
        {workout.sessionName}
      </AppText>
      <Badge
        label={
          workout.pending.length === 0
            ? 'Saved to your account'
            : journal.syncing
              ? 'Uploading…'
              : 'Saved on phone · upload pending'
        }
        tone="brand"
        style={{ alignSelf: 'center' }}
      />
      {workout.pending.length > 0 && (
        <AppButton
          title="Retry upload"
          variant="ghost"
          busy={journal.syncing}
          onPress={() => {
            void journal.controller?.retryWorkout(workout.id);
          }}
        />
      )}
      {workout.syncError && <Notice title="Upload pending" message={workout.syncError} />}
      <WorkoutSaveNotice />
      <PersonalRecords
        names={records}
        shareWorkout={shareWorkout}
        shareTexts={personalRecordShareTexts(workout, journal.data.preferences.units)}
      />
      <WorkoutXp xp={xp} />
      <View style={{ width: '100%', maxWidth: theme.sizes.summaryWidth }}>
        <Grid>
          {stats.map((stat) => (
            <Card key={stat.label} style={{ flex: 1, padding: theme.spacing.md }}>
              <AppText variant="eyebrow" tone="muted" style={{ textAlign: 'center' }}>
                {stat.label}
              </AppText>
              <AppText variant="pageTitle" tone="brand" style={{ textAlign: 'center' }}>
                {stat.value}
              </AppText>
            </Card>
          ))}
        </Grid>
      </View>
      <RecapCard
        workoutId={workout.id}
        local={
          workout.pending.length > 0 ? localRecap(workout, journal.data.workouts, bodyweightKg) : undefined
        }
      />
      <WorkoutTiming workout={workout} />
      <WorkoutEnergy workout={workout} />
      <View style={{ width: '100%', maxWidth: theme.sizes.summaryWidth }}>
        <WorkoutCalendarAction workout={workout} />
      </View>

      <WorkoutHrRecovery workout={workout} />
      <RecapLifts workout={workout} />
      {openPlanProgress && <PlanProgressCard onOpen={openPlanProgress} />}
      <NextPrescription />
      <Stack style={{ width: '100%', maxWidth: theme.sizes.summaryWidth }}>
        {openCoach && (
          <AppButton
            title="Ask AI Coach"
            icon="coach"
            variant="primary"
            // #3896 step 6: about this workout once the server has it; before then, as before.
            onPress={() =>
              launchCoach(
                workout.pending.length === 0 && workout.syncedAt
                  ? { context: { origin: 'recap', workoutId: workout.id } }
                  : {},
              )
            }
          />
        )}
        <Stack direction="row">
          <AppButton
            title="Share"
            icon="share"
            variant="surface"
            onPress={() => {
              shareWorkout();
            }}
            style={{ flex: 1 }}
          />
          <AppButton
            title="Done"
            variant="surface"
            onPress={closeWorkout}
            style={{ flex: 1 }}
          />
        </Stack>
      </Stack>
    </PageLayout>
  );
}
