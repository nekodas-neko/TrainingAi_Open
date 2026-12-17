import { todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { trendsSpec } from '../../health/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { SpokenRow } from '../components/SpokenRow';
import { TrialOff } from '../components/TrialOff';
import { spokenCard } from '../data/spoken';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { WEAR_DAYS, dayLabel, dayText, hasWearReading, summaryLines, wearView } from '../data/wear-gaps';

/**
 * Trial: the hours the device was worn on each of the last 13 whole days, and which days are low wear. It reads the
 * health trends the app already reads, changes no score and claims no cause for a day with no reading.
 */
export function WearGapsTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('wear-gaps', today);
  const trends = useTrialResource(trendsSpec(today), gate);
  const view = trends.data ? wearView(trends.data.trends, today) : null;
  const shown = trialView({ gate, hasData: !!view, loading: trends.loading, empty: !!view && !hasWearReading(view) });
  const lines = view ? summaryLines(view) : [];
  return (
    <PageLayout
      title="Wear and gaps"
      subtitle={`Trial · last ${WEAR_DAYS} days`}
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Wear and gaps" busy={trends.loading} error={trends.data ? trends.error : null} onRetry={trends.refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={trends.refreshing} onRefresh={gate === 'on' ? trends.refresh : undefined}>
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
              title="Couldn’t load your wear hours"
              message="Check your connection and try again."
              action="Retry"
              loading={trends.refreshing}
              onAction={trends.refresh}
            />
          ) : shown === 'empty' ? (
            <StateCard
              title="No wear hours in the last 13 days"
              message="Once your device has recorded how long it was worn, each day shows here."
            />
          ) : (
            <>
              <Card accessible accessibilityLabel={spokenCard(...lines)}>
                {lines.map((line) => (
                  <AppText key={line} variant="label">
                    {line}
                  </AppText>
                ))}
              </Card>
              <Card>
                <AppText variant="heading">The days</AppText>
                <AppText variant="caption" tone="muted">
                  Newest first, not counting today. Low wear is only a day under the wear line; a day with no reading is shown as such.
                </AppText>
                {view.days.map((day) => (
                  <SpokenRow
                    key={day.date}
                    label={dayLabel(day)}
                    text={dayText(day)}
                    labelProps={{ variant: 'label' }}
                    textProps={{ variant: 'caption', tone: 'muted', style: { fontVariant: ['tabular-nums'] } }}
                  />
                ))}
              </Card>
              <AppText variant="caption" tone="muted">
                A record of the hours only: it changes no score, and nothing in the app reads it.
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
