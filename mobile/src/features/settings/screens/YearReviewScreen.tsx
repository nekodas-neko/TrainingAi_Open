import { failureLine } from '../../../core/sync/clock';
import { z } from 'zod';
import { todayInTz } from '@trainingai/shared/date-utils';
import { formatCount } from '@trainingai/shared/format/number';
import { lastTwelveMonthLabels } from '../data/year-months';
import { yearTiles } from '../data/year-tiles';
import { useWeightUnitsByName } from '../../workouts/logging/WorkoutJournalProvider';
import { estimatedOneRmLine, oneRmTextIn } from '../../workouts/logging/preferences';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import {
  AppText,
  Card,
  Grid,
  MetricTile,
  BarChart,
  PageLayout,
  Stack,
  StatusIndicator,
  TabPanel,
  Skeleton,
  StateCard,
} from '../../../shared/ui';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { yearReviewView } from '../data/year-review-state';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { SignInCard } from '../../account/components/SignIn';
const schema = z.object({
  sessionCount: z.number(),
  totalSets: z.number(),
  totalVolumeKg: z.number(),
  totalMinutes: z.number(),
  prCount: z.number(),
  longestWeeklyStreak: z.number(),
  monthlySessionCounts: z.array(z.number()),
  topExercises: z.array(
    z.object({
      exerciseName: z.string(),
      setCount: z.number(),
      first1rm: z.number().nullable(),
      last1rm: z.number().nullable(),
      exerciseType: z.string().nullable(),
    }),
  ),
  biggestPr: z
    .object({
      exerciseName: z.string(),
      estimated1rm: z.number(),
      exerciseType: z.string().nullable(),
    })
    .nullable(),
});
export function YearReviewScreen({
  onBack,
  openAccount,
}: {
  onBack: () => void;
  openAccount: () => void;
}) {
  const unitOfLift = useWeightUnitsByName();
  const state = useWorkoutResource({ path: '/api/year-review', ttl: 1800000, schema }),
    { theme } = useTheme(),
    { timezone } = useWorkoutContext();
  const data = state.data;
  const view = yearReviewView({ hasData: !!data, connected: state.connected, error: state.error });
  const months = lastTwelveMonthLabels(todayInTz(timezone));
  return (
    <PageLayout
      title="Your year"
      subtitle="The last 12 months"
      onBack={onBack}
      actions={
        <StatusIndicator
          label="Your year"
          busy={state.loading}
          error={data ? state.error : null}
          onRetry={state.refresh}
        />
      }
    >
      <TabPanel refreshing={state.refreshing} onRefresh={state.refresh}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }}>
          {view === 'signed-out' ? (
            <SignInCard
              otherwise={
                <StateCard
                  title="Connect your account"
                  message="Sign in to see your year."
                  action="Sign in"
                  onAction={openAccount}
                />
              }
            />
          ) : view === 'failed' ? (
            <StateCard
              error
              title="Couldn’t load your year"
              message={failureLine(state.error, 'Check your connection and try again.')}
              action="Retry"
              loading={state.loading || state.refreshing}
              onAction={state.refresh}
            />
          ) : !data ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : (
            <>
              <Grid columns={2}>
                {yearTiles(data).map(({ label, value, unit }) => (
                  <MetricTile key={label} label={label} value={value} unit={unit} />
                ))}
              </Grid>
              <Card>
                <AppText variant="heading">Sessions by month</AppText>
                <BarChart
                  label="Sessions by month"
                  unit="sessions"
                  height={theme.sizes.weekVolumeChart}
                  yAxis
                  tickCount={4}
                  bars={data.monthlySessionCounts.map((value, index) => ({
                    label: months[index],
                    value,
                    colors: [theme.colors.brand],
                  }))}
                />
              </Card>
              {data.biggestPr && (
                <Card>
                  <AppText variant="heading">Biggest personal record</AppText>
                  <AppText>{data.biggestPr.exerciseName}</AppText>
                  <AppText variant="hero">
                    {data.biggestPr.exerciseType === 'bodyweight'
                      ? `${data.biggestPr.estimated1rm.toFixed(1)} BW-relative index`
                      : (estimatedOneRmLine(data.biggestPr.estimated1rm, data.biggestPr.exerciseType, unitOfLift(data.biggestPr.exerciseName)) ?? '—')}
                  </AppText>
                </Card>
              )}
              <Card>
                <AppText variant="heading">Top exercises</AppText>
                {data.topExercises.length ? (
                  data.topExercises.map((row) => (
                    <Stack key={row.exerciseName}>
                      <AppText variant="label">
                        {row.exerciseName} · {formatCount(row.setCount)} {row.setCount === 1 ? 'set' : 'sets'}
                      </AppText>
                      <AppText variant="caption" tone="muted">
                        {row.exerciseType === 'bodyweight'
                          ? `${row.first1rm?.toFixed(1) ?? '—'} → ${row.last1rm?.toFixed(1) ?? '—'} BW-relative index`
                          : `${oneRmTextIn(row.first1rm, row.exerciseType, unitOfLift(row.exerciseName)) ?? '—'} → ${estimatedOneRmLine(row.last1rm, row.exerciseType, unitOfLift(row.exerciseName)) ?? '—'}`}
                      </AppText>
                    </Stack>
                  ))
                ) : (
                  <AppText tone="muted">No recorded exercises yet.</AppText>
                )}
              </Card>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
