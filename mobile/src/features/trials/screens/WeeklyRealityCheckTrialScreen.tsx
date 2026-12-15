import { todayInTz } from '@trainingai/shared/date-utils';
import { MIN_WEIGH_INS } from '@trainingai/shared/nutrition/adaptive-tdee';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import {
  MIN_COMPLETE_DAYS,
  REALITY_DAYS,
  WEEK_DAYS,
  countedDaysSpec,
  intakeLine,
  realityCheck,
  trendLine,
  weekLabel,
  type WeekFigures,
} from '../data/reality-check';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { countedWithin } from '../data/shared-reads';
import { yearRowsSpec } from '../data/year-rows';
import { ComparisonLines } from '../components/ComparisonLines';
import { TrialOff } from '../components/TrialOff';

function WeekCard({ title, week }: { title: string; week: WeekFigures }) {
  const lines = [
    {
      label: 'Weight trend',
      text: trendLine(week),
    },
    { label: 'Average logged intake', text: intakeLine(week) },
    { label: 'Days food logging was finished', text: `${week.completeDays} of ${WEEK_DAYS} days` },
  ];
  return (
    <Card>
      <AppText variant="heading">{title}</AppText>
      <AppText variant="caption" tone="muted">
        {weekLabel(week.from, week.to)}
      </AppText>
      <ComparisonLines lines={lines} />
      {week.trendUnreliable ? (
        <AppText variant="caption" tone="muted">
          Trend not reliable this week: {week.trendUnreliable}.
        </AppText>
      ) : null}
      {week.intakeUnreliable ? (
        <AppText variant="caption" tone="muted">
          Intake not reliable this week: {week.intakeUnreliable}.
        </AppText>
      ) : null}
    </Card>
  );
}

/**
 * Trial: the last complete week beside the one before it: the weight trend, the average logged intake, and how
 * many days logging was marked complete. Read-only; it suggests no change.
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
  const check = days.data && rows ? realityCheck(today, countedWithin(days.data, today, REALITY_DAYS), rows) : null;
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
                The trend is the line through each week’s weigh-ins, and needs at least {MIN_WEIGH_INS} of them. The intake average needs{' '}
                {MIN_COMPLETE_DAYS} days marked complete. Today is left out.
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
