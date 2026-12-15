import { todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { TrialOff } from '../components/TrialOff';
import { ROUTE_NOTE, groupTitle, leftOutLines, repeatLine, routeRepeats, routeRepeatsSpec } from '../data/route-repeats';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';

/**
 * Trial: your runs of the last 90 days grouped by where they start and finish and by distance, with each group's
 * runs, paces and heart rates. Reads the runs Race times reads; groups are worked out here and never saved or sent.
 */
export function RouteRepeatsTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('route-repeats', today);
  const runs = useTrialResource(routeRepeatsSpec, gate);
  const result = runs.data ? routeRepeats(runs.data.activityLogs, today) : null;
  const shown = trialView({ gate, hasData: !!result, loading: runs.loading, empty: !!result && result.considered === 0 });
  return (
    <PageLayout
      title="Same-route repeats"
      subtitle="Trial · runs of the last 90 days"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Same-route repeats" busy={runs.loading} error={result ? runs.error : null} onRetry={runs.refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={runs.refreshing} onRefresh={gate === 'on' ? runs.refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' || !result ? (
            <StateCard
              error
              title="Couldn’t load your runs"
              message="Check your connection and try again."
              action="Retry"
              loading={runs.refreshing}
              onAction={runs.refresh}
            />
          ) : shown === 'empty' ? (
            <StateCard title="No run in the last 90 days" message="Record runs with a route and the ones you repeat are grouped here." />
          ) : (
            <>
              {result.groups.length === 0 ? (
                <StateCard title="No repeated route yet" message="A route shows here once two runs start and finish in the same places and are about the same length." />
              ) : (
                result.groups.map((group) => {
                  const head = groupTitle(group);
                  return (
                    <Card key={group.runs[0].key}>
                      <Stack gap="xs" accessible accessibilityLabel={head.label}>
                        <AppText variant="heading">{head.title}</AppText>
                        <AppText variant="caption" tone="muted">{group.summary}</AppText>
                      </Stack>
                      <Stack gap="md">
                        {group.runs.map((run) => {
                          const line = repeatLine(run);
                          return (
                            <Stack key={line.key} gap="xs" accessible accessibilityLabel={line.label}>
                              <AppText variant="label">{line.title}</AppText>
                              {line.lines.map((text) => (
                                <AppText key={text} variant="caption" style={{ fontVariant: ['tabular-nums'] }}>{text}</AppText>
                              ))}
                            </Stack>
                          );
                        })}
                      </Stack>
                    </Card>
                  );
                })
              )}
              {leftOutLines(result).map((line) => (
                <AppText key={line} tone="muted">{line}</AppText>
              ))}
              <AppText variant="caption" tone="muted">{ROUTE_NOTE}</AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
