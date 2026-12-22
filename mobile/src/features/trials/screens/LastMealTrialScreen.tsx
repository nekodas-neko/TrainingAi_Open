import { todayInTz } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { AppText, Card, PageLayout, Skeleton, Stack, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { GroupCard } from '../components/GroupCard';
import { TrialOff } from '../components/TrialOff';
import { NIGHTS, gapLines, lastMeal, leftOutLines, mealSleepSpec } from '../data/last-meal';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { ReadFailedCard } from '../components/ReadFailedCard';
import { HRV_GLOSS } from '../data/terms';

/**
 * Trial: the last 30 nights grouped by the gap between the last food eaten and the sleep start, with each group's
 * nights, time to fall asleep, lowest heart rate and HRV. Nights without evening food or measured sleep are counted.
 */
export function LastMealTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('last-meal', today);
  const read = useTrialResource(mealSleepSpec, gate);
  const result = read.data ? lastMeal(read.data.nights, today) : null;
  const shown = trialView({ gate, hasData: !!result, loading: read.loading, empty: false });
  const leftOut = result ? leftOutLines(result) : [];
  return (
    <PageLayout
      title="Last meal to bedtime"
      subtitle={`Trial · last ${NIGHTS} nights`}
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Last meal to bedtime" busy={read.loading} error={result ? read.error : null} onRetry={read.refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={read.refreshing} onRefresh={gate === 'on' ? read.refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' || !result ? (
            <ReadFailedCard
              title="Couldn’t load your nights"
              loading={read.refreshing}
              onRetry={read.refresh}
            />
          ) : (
            <>
              {result.groups.map((g) => {
                const b = gapLines(g);
                return <GroupCard key={g.group} title={b.title} count={plural(g.days, 'night', 'nights')} lines={b.lines} label={b.label} />;
              })}
              {leftOut.map((line) => (
                <AppText key={line} tone="muted">{line}</AppText>
              ))}
              <AppText variant="caption" tone="muted">
                {`The gap is from the last food you logged that evening, at the time you ate it, to when you fell asleep. Only food eaten from midday on counts. A group needs at least 5 nights before a figure is shown. This shows what happened, not what causes it. Nothing in the app reads it. ${HRV_GLOSS}`}
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
