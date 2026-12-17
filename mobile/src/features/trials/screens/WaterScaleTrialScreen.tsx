import { todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { SpokenRow } from '../components/SpokenRow';
import { TrialOff } from '../components/TrialOff';
import { spokenCard } from '../data/spoken';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { WATER_DAYS, WATER_NOTE, groupText, leftOutLine, waterEmpty, waterRowsSpec, waterView } from '../data/water-scale';

/**
 * Trial: the change in the next morning's weigh-in after days with 2.5 litres of water or more, beside days under
 * 1.5 litres, over the last 90 days. Reads the year of body rows the app already reads. It shows a link, never a cause,
 * and sets no target.
 */
export function WaterScaleTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('water-scale', today);
  const body = useTrialResource(waterRowsSpec(today), gate);
  const rows = body.data?.measuredOverview;
  const view = rows ? waterView(rows, today) : null;
  const shown = trialView({ gate, hasData: !!view, loading: body.loading, empty: !!view && waterEmpty(view) });
  const leftOut = view ? leftOutLine(view) : null;
  return (
    <PageLayout
      title="Water and the scale"
      subtitle={`Trial · last ${WATER_DAYS} days`}
      onBack={onBack}
      actions={gate === 'on' ? <StatusIndicator label="Water and the scale" busy={body.loading} error={view ? body.error : null} onRetry={body.refresh} /> : undefined}
    >
      <TabPanel refreshing={body.refreshing} onRefresh={gate === 'on' ? body.refresh : undefined}>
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
              title="Couldn’t load your weigh-ins and water"
              message="Check your connection and try again."
              action="Retry"
              actionLabel="Retry water and the scale"
              loading={body.refreshing}
              onAction={body.refresh}
            />
          ) : shown === 'empty' ? (
            <StateCard
              title="No days to compare yet"
              message={`Once a day with water logged has a weigh-in that day and the next morning, the change shows here.`}
            />
          ) : (
            <>
              <Card>
                <AppText variant="heading">The next morning’s weigh-in</AppText>
                {view.groups.map((group) => (
                  <SpokenRow
                    key={group.key}
                    label={group.label}
                    text={groupText(group)}
                    labelProps={{ variant: 'label' }}
                    textProps={{ variant: 'caption', tone: 'muted', style: { flexShrink: 1, textAlign: 'right' } }}
                  />
                ))}
              </Card>
              {leftOut ? (
                <Card accessible accessibilityLabel={spokenCard(leftOut)}>
                  <AppText variant="caption" tone="muted">
                    {leftOut}
                  </AppText>
                </Card>
              ) : null}
              <AppText variant="caption" tone="muted">
                {WATER_NOTE}
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
