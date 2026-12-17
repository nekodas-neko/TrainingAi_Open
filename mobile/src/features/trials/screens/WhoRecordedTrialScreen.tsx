import { todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { SpokenRow } from '../components/SpokenRow';
import { TrialOff } from '../components/TrialOff';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { WHO_DAYS, WHO_NOTE, kindText, whoActivitySpec, whoEmpty, whoSleepSpec, whoView } from '../data/who-recorded';

/**
 * Trial: for sleep and workouts, which source recorded each over the last 30 days, with counts; for heart rate, steps
 * and weight, that the phone holds no source. Both reads are needed: a failed one is a failed screen, never a kind that
 * looks like it had no records. It ranks no source and changes no setting.
 */
export function WhoRecordedTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('who-recorded', today);
  const sleep = useTrialResource(whoSleepSpec(today), gate);
  const logs = useTrialResource(whoActivitySpec, gate);
  const view = sleep.data && logs.data ? whoView(sleep.data, logs.data.activityLogs, today) : null;
  const reads = [sleep, logs];
  const busy = reads.some((r) => r.loading);
  const refreshing = reads.some((r) => r.refreshing);
  const refresh = () => reads.forEach((r) => r.refresh());
  const error = reads.find((r) => r.error)?.error ?? null;
  const shown = trialView({ gate, hasData: !!view, loading: busy, empty: !!view && whoEmpty(view) });
  return (
    <PageLayout
      title="Who recorded what"
      subtitle={`Trial · last ${WHO_DAYS} days`}
      onBack={onBack}
      actions={gate === 'on' ? <StatusIndicator label="Who recorded what" busy={busy} error={view ? error : null} onRetry={refresh} /> : undefined}
    >
      <TabPanel refreshing={refreshing} onRefresh={gate === 'on' ? refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' || !view ? (
            <StateCard
              error
              title="Couldn’t load your sleep and workouts"
              message="Check your connection and try again."
              action="Retry"
              actionLabel="Retry who recorded what"
              loading={refreshing}
              onAction={refresh}
            />
          ) : shown === 'empty' ? (
            <StateCard title={`No sleep or workouts in the last ${WHO_DAYS} days`} message="Once some are recorded, the source of each shows here." />
          ) : (
            <>
              <Card>
                <AppText variant="heading">Where each kind came from</AppText>
                {view.rows.map((row) => (
                  <SpokenRow
                    key={row.kind}
                    label={row.kind}
                    text={kindText(row)}
                    labelProps={{ variant: 'label' }}
                    textProps={{ variant: 'caption', tone: 'muted', style: { flexShrink: 1, textAlign: 'right' } }}
                  />
                ))}
              </Card>
              <AppText variant="caption" tone="muted">
                {WHO_NOTE}
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
