import { todayInTz } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { MIN_WEIGH_INS } from '@trainingai/shared/nutrition/adaptive-tdee';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import {
  MIN_COMPLETE_DAYS,
  REALITY_ENERGY_NOTE,
  WEEK_DAYS,
  balanceText,
  countedDaysSpec,
  kcalText,
  realityCheck,
  trendText,
  type WeekFigures,
} from '../data/reality-check';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { yearRowsSpec } from '../data/year-rows';
import { ComparisonLines } from '../components/ComparisonLines';
import { TrialOff } from '../components/TrialOff';

function WeekCard({ title, week }: { title: string; week: WeekFigures }) {
  const lines = [
    {
      label: 'Weight trend',
      text: week.trendKg === null ? 'none' : `${trendText(week.trendKg)} from ${plural(week.weighIns, 'weigh-in', 'weigh-ins')}`,
    },
    { label: 'Average logged intake', text: week.avgIntakeKcal === null ? 'none' : kcalText(week.avgIntakeKcal) },
    { label: 'Logging marked complete', text: `${week.completeDays} of ${WEEK_DAYS} days` },
    ...(week.impliedBurnKcal !== null && week.balanceKcal !== null
      ? [
          { label: 'Trend as energy', text: balanceText(week.balanceKcal) },
          { label: 'Implied burn', text: `${kcalText(week.impliedBurnKcal)} a day` },
        ]
      : []),
  ];
  return (
    <Card>
      <AppText variant="heading">{title}</AppText>
      <AppText variant="caption" tone="muted">
        {week.from} to {week.to}
      </AppText>
      <ComparisonLines lines={lines} />
      {week.unreliable ? (
        <AppText variant="caption" tone="muted">
          Not reliable this week: {week.unreliable}. So no implied burn is shown.
        </AppText>
      ) : null}
    </Card>
  );
}

/**
 * Trial: the last complete week beside the one before it: the weight trend, the average logged intake, how
 * many days logging was marked complete, and what the trend implies. Read-only; it suggests no change.
 */
export function WeeklyRealityCheckTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('weekly-reality-check', today);
  const days = useTrialResource(countedDaysSpec(today), gate);
  const body = useTrialResource(yearRowsSpec(today), gate);
  // Both reads are needed: a figure built on one of them would be a different week.
  // A body answer without its rows is a failed read, never a year with no weigh-ins.
  const rows = body.data?.measuredOverview;
  const check = days.data && rows ? realityCheck(today, days.data, rows) : null;
  const busy = days.loading || body.loading;
  const shown = trialView({ gate, hasData: !!check, loading: busy, empty: false });
  const refresh = () => {
    days.refresh();
    body.refresh();
  };
  return (
    <PageLayout
      title="Weekly reality check"
      subtitle="Trial · last two weeks"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Weekly reality check" busy={busy} error={check ? (days.error ?? body.error) : null} onRetry={refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={days.refreshing || body.refreshing} onRefresh={gate === 'on' ? refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' || !check ? (
            <StateCard
              error
              title="Couldn’t load your weeks"
              message="Check your connection and try again."
              action="Retry"
              loading={days.refreshing || body.refreshing}
              onAction={refresh}
            />
          ) : (
            <>
              <Card>
                <AppText variant="eyebrow" tone="muted">
                  The two weeks
                </AppText>
                <AppText>{check.sentence}</AppText>
              </Card>
              <WeekCard title="Last week" week={check.last} />
              <WeekCard title="The week before" week={check.prior} />
              <AppText variant="caption" tone="muted">
                The trend is the line through each week’s weigh-ins. {REALITY_ENERGY_NOTE} A week needs {MIN_COMPLETE_DAYS} days marked
                complete and at least {MIN_WEIGH_INS} weigh-ins before an implied burn is shown. Today is left out.
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
