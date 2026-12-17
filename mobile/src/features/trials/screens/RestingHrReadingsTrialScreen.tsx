import { todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { sleepSpec } from '../../health/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { SpokenRow } from '../components/SpokenRow';
import { TrialOff } from '../components/TrialOff';
import { spokenCard } from '../data/spoken';
import { READING_NIGHTS_QUERY, READING_NOTE, READING_WEEKS, hasReadings, movementLine, readingWeeks, weekLabel, weekText } from '../data/resting-hr-readings';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { yearRowsSpec } from '../data/year-rows';

/**
 * Trial: three stored resting heart rate numbers side by side for each of the last 8 weeks: the day's resting
 * heart rate, the night's lowest and the night's average. No new metric: it only lines them up. Both reads are
 * needed, so a failed one is a failed screen, never a row from fewer sources.
 */
export function RestingHrReadingsTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('resting-hr-readings', today);
  const body = useTrialResource(yearRowsSpec(today), gate);
  const sleep = useTrialResource({ ...sleepSpec(today), query: { to: today, ...READING_NIGHTS_QUERY } }, gate);
  const rows = body.data?.measuredOverview;
  const view = rows && sleep.data ? readingWeeks(today, rows, sleep.data) : null;
  const reads = [body, sleep];
  const busy = reads.some((r) => r.loading);
  const refreshing = reads.some((r) => r.refreshing);
  const refresh = () => reads.forEach((r) => r.refresh());
  const error = reads.find((r) => r.error)?.error ?? null;
  const shown = trialView({ gate, hasData: !!view, loading: busy, empty: !!view && !hasReadings(view) });
  const movement = view ? movementLine(view) : null;
  return (
    <PageLayout
      title="Resting heart rate, three readings"
      subtitle={`Trial · last ${READING_WEEKS} weeks`}
      onBack={onBack}
      actions={
        gate === 'on' ? <StatusIndicator label="Resting heart rate, three readings" busy={busy} error={view ? error : null} onRetry={refresh} /> : undefined
      }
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
              title="Couldn’t load your heart rate"
              message="Check your connection and try again."
              action="Retry"
              loading={refreshing}
              onAction={refresh}
            />
          ) : shown === 'empty' ? (
            <StateCard
              title="No resting heart rate in these weeks"
              message="Once your day and night heart rate have been recorded, each week’s figures show here."
            />
          ) : (
            <>
              {movement ? (
                <Card accessible accessibilityLabel={spokenCard(movement)}>
                  <AppText variant="label">{movement}</AppText>
                </Card>
              ) : null}
              <Card>
                <AppText variant="heading">The weeks</AppText>
                <AppText variant="caption" tone="muted">
                  Newest first. Each week is 7 days; today is not counted.
                </AppText>
                {[...view.weeks].reverse().map((week) => (
                  <SpokenRow
                    key={week.from}
                    label={weekLabel(week)}
                    text={weekText(week)}
                    labelProps={{ variant: 'label' }}
                    textProps={{ variant: 'caption', tone: 'muted', style: { flexShrink: 1, textAlign: 'right' } }}
                  />
                ))}
              </Card>
              <AppText variant="caption" tone="muted">
                {READING_NOTE}
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
