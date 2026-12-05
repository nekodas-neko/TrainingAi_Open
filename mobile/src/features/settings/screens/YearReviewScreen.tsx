import { z } from 'zod';
import { todayInTz } from '@trainingai/shared/date-utils';
import { formatCount } from '@trainingai/shared/format/number';
import { lastTwelveMonthLabels } from '../data/year-months';
import { yearTiles } from '../data/year-tiles';
import { useWeightUnitsByName } from '../../workouts/logging/WorkoutJournalProvider';
import { loadLabel } from '../../workouts/logging/preferences';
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
} from '../../../shared/ui';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { useTheme } from '../../../shared/theme/ThemeProvider';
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
/** A stored-kilogram 1RM in the lift's unit, one decimal as the screen always read it (#4270). */
function yearLoad(kg: number, unit: 'kg' | 'lb') {
  return unit === 'lb' ? loadLabel(kg, 'lb') : `${kg.toFixed(1)} kg`;
}

export function YearReviewScreen({ onBack }: { onBack: () => void }) {
  const unitOfLift = useWeightUnitsByName();
  const state = useWorkoutResource({ path: '/api/year-review', ttl: 1800000, schema }),
    { theme } = useTheme(),
    { timezone } = useWorkoutContext();
  const data = state.data;
  const months = lastTwelveMonthLabels(todayInTz(timezone));
  return (
    <PageLayout
      title="Your Year"
      subtitle="The last 12 months"
      onBack={onBack}
      actions={
        <StatusIndicator
          label="Your Year"
          busy={state.loading}
          error={state.error}
          onRetry={state.refresh}
        />
      }
    >
      <TabPanel>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }}>
          {!data ? (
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
                      : `${yearLoad(data.biggestPr.estimated1rm, unitOfLift(data.biggestPr.exerciseName))} estimated 1RM`}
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
                          : `${row.first1rm == null ? '—' : yearLoad(row.first1rm, unitOfLift(row.exerciseName))} → ${row.last1rm == null ? '—' : yearLoad(row.last1rm, unitOfLift(row.exerciseName))} estimated 1RM`}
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
