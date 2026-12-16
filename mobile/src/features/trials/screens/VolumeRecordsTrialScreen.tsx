import { todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { loadLabel } from '../../workouts/logging/preferences';
import { useWeightUnitsByName } from '../../workouts/logging/WorkoutJournalProvider';
import { exerciseHistorySpec, recordsSpec } from '../../workouts/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { liftBests, type LiftBest } from '../data/record-age';
import { HISTORY_SESSIONS, RECENT_DAYS } from '../data/rep-records';
import { trialView, type TrialGate } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { countLine, hasRecords, recordRows, volumeRecords, volumeText } from '../data/volume-records';
import { TrialOff } from '../components/TrialOff';

/**
 * Trial: for each main lift, its best single set, best session by total volume and most reps in one set, each
 * with its date and the last 30 days marked. Read from the lift histories Rep-range records reads; nothing else reads it.
 */
export function VolumeRecordsTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('volume-records', today);
  const records = useTrialResource(recordsSpec, gate);
  const lifts = records.data ? liftBests(records.data.records, timezone) : [];
  const shown = trialView({ gate, hasData: !!records.data, loading: records.loading, empty: !!records.data && lifts.length === 0 });
  return (
    <PageLayout
      title="Volume records"
      subtitle="Trial · main lifts"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Volume records" busy={records.loading} error={records.data ? records.error : null} onRetry={records.refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={records.refreshing} onRefresh={gate === 'on' ? records.refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' ? (
            <StateCard
              error
              title="Couldn’t load your lifts"
              message="Check your connection and try again."
              action="Retry"
              actionLabel="Retry volume records"
              loading={records.refreshing}
              onAction={records.refresh}
            />
          ) : shown === 'empty' ? (
            <StateCard
              title="No main lift logged yet"
              message="Log a squat, bench press, deadlift, overhead press or barbell row, and its volume records show here."
            />
          ) : (
            <>
              {lifts.map((lift) => (
                <LiftCard key={lift.lift} lift={lift} gate={gate} today={today} />
              ))}
              <AppText variant="caption" tone="muted">
                {`A session’s volume is the total the app stored for that lift, as it counts it everywhere else. A set’s figure is its weight times its reps. “New” means set in the last ${RECENT_DAYS} days. Deload sessions and sets with no weight are left out. From the latest ${HISTORY_SESSIONS} sessions of each lift. Nothing in the app reads it.`}
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}

/** One lift's records: reads that lift's history alone, through the trial gate. */
function LiftCard({ lift, gate, today }: { lift: LiftBest; gate: TrialGate; today: string }) {
  const { theme } = useTheme();
  const unitOfLift = useWeightUnitsByName();
  const history = useTrialResource(exerciseHistorySpec(lift.exerciseName), gate);
  const unit = unitOfLift(lift.exerciseName);
  if (!history.data) {
    return history.error ? (
      <StateCard
        error
        title={`Couldn’t load ${lift.label.toLowerCase()}`}
        message="Check your connection and try again."
        action="Retry"
        actionLabel={`Retry ${lift.label.toLowerCase()} history`}
        loading={history.refreshing}
        onAction={history.refresh}
      />
    ) : (
      <Card>
        <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
      </Card>
    );
  }
  const result = volumeRecords(history.data.entries, today);
  if (!hasRecords(result)) {
    return <StateCard title={lift.label} message={`No logged set of ${lift.label.toLowerCase()} to read yet. Deload sessions are left out.`} />;
  }
  const rows = recordRows(lift.label, result, { load: (kg) => loadLabel(kg, unit), volume: (kg) => volumeText(kg, unit) });
  return (
    <Card>
      <AppText variant="heading">{lift.label}</AppText>
      <AppText variant="caption" tone="muted">{countLine(result)}</AppText>
      {rows.map((row) => (
        <Stack key={row.key} direction="row" justify="space-between" accessible accessibilityLabel={row.spoken}>
          <AppText variant="label">{row.label}</AppText>
          <AppText variant="caption" style={{ fontVariant: ['tabular-nums'], flexShrink: 1, textAlign: 'right' }}>{row.text}</AppText>
        </Stack>
      ))}
    </Card>
  );
}
