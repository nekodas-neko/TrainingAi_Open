import { formatDateDisplay, todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { oneRmTextIn } from '../../workouts/logging/preferences';
import { useWeightUnitsByName } from '../../workouts/logging/WorkoutJournalProvider';
import { recordsSpec } from '../../workouts/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { ageLabel, ageRows, agoText, liftBests } from '../data/record-age';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { TrialOff } from '../components/TrialOff';
import { ReadFailedCard } from '../components/ReadFailedCard';
import { E1RM_GLOSS } from '../data/terms';

/**
 * Trial: each main lift sorted by how long since its best estimated one-rep max. Elapsed days only: it
 * says nothing about why, and nothing else in the app reads it.
 */
export function RecordAgeTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('record-age', today);
  const records = useTrialResource(recordsSpec, gate);
  const unitOfLift = useWeightUnitsByName();
  const rows = records.data ? ageRows(liftBests(records.data.records, timezone), today) : [];
  const shown = trialView({ gate, hasData: !!records.data, loading: records.loading, empty: !!records.data && rows.length === 0 });
  return (
    <PageLayout
      title="Time since each record"
      subtitle="Trial · main lifts"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator
            label="Time since each record"
            busy={records.loading}
            error={records.data ? records.error : null}
            onRetry={records.refresh}
          />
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
            <ReadFailedCard
              title="Couldn’t load your records"
              loading={records.refreshing}
              onRetry={records.refresh}
            />
          ) : shown === 'empty' ? (
            <StateCard
              title="No main lift logged yet"
              message="Log a squat, bench press, deadlift, overhead press or barbell row, and the time since its best shows here."
            />
          ) : (
            <>
              {rows.map((row) => {
                const best = oneRmTextIn(row.oneRmKg, 'weighted', unitOfLift(row.exerciseName)) ?? '';
                return (
                  <Card key={row.lift} accessible accessibilityLabel={ageLabel(row, best)}>
                    <Stack direction="row" justify="space-between" align="center">
                      <AppText variant="heading">{row.label}</AppText>
                      <AppText variant="label" style={{ fontVariant: ['tabular-nums'] }}>
                        {agoText(row.days)}
                      </AppText>
                    </Stack>
                    <AppText variant="caption" tone="muted" style={{ fontVariant: ['tabular-nums'] }}>
                      {best} estimated one-rep max · {formatDateDisplay(row.day, 'short')}
                    </AppText>
                  </Card>
                );
              })}
              <AppText variant="caption" tone="muted">
                Sorted by days since each lift’s best estimated one-rep max, longest first. It counts days only. Nothing in the app reads it. {E1RM_GLOSS}
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
