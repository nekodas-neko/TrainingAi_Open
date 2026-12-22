import { weekStartForDay } from '@trainingai/shared/date-utils';
import { useHealthClock } from '../data/HealthDataProvider';
import { plural } from '@trainingai/shared/format/plural';
import { trendRowsFor, TREND_WEEK_TIME_DOMAIN } from '@trainingai/shared/nutrition/day-trends';
import { weekDelta } from '@trainingai/shared/health/week-delta';
import {
  AppText,
  Card,
  Grid,
  Icon,
  BarChart,
  MarkdownText,
  Stack,
  StatusIndicator,
} from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWeightUnitsByName } from '../../workouts/logging/WorkoutJournalProvider';
import { WorkoutLayout } from '../../workouts/components/WorkoutLayout';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { digestSpec, monthWindowSpec, metricValue } from '../data/models';
import { HealthViewReady } from '../components/HealthViewReady';
import { TrendRowCard } from '../components/TrendRowCard';
import { WeekMetricTile } from '../components/WeekMetricTile';
import { muscleVolumeCaption } from '../data/training-view';
import { MuscleVolumeFigure } from '../components/MuscleVolumeFigure';
import {
  fixedValue,
  digestLines,
  trainingHeadline,
  volumeTickLabel,
  prDetail,
  weekdayInitial,
  weekdayName,
  weekMuscleRows,
  weekRangeLabel,
  weekRelativeWord,
} from '../data/week-view';
export function HealthWeekScreen({ week, onBack }: { week: string; onBack: () => void }) {
  const { theme } = useTheme();
  const { today } = useHealthClock();
  const when = weekRelativeWord(week, weekStartForDay(today));
  const state = useWorkoutResource(digestSpec(week));
  const unitOfLift = useWeightUnitsByName();
  const m = state.data?.metrics;
  const training = m ? trainingHeadline(m.training.volumeKg, m.training.sessions) : null;
  return (
    <WorkoutLayout
      title="Week in review"
      onBack={onBack}
      backLabel="Back to Health"
      actions={
        <StatusIndicator
          label="Weekly review"
          busy={state.loading}
          error={state.error}
          onRetry={state.refresh}
        />
      }
    >
      <AppText variant="caption" tone="muted" style={{ textAlign: 'center' }}>
        {m ? weekRangeLabel(m.weekStart, m.weekEnd) : weekRangeLabel(week, undefined)}
      </AppText>
      <HealthViewReady view="week" requests={[digestSpec(week), monthWindowSpec(week)]}>
        {state.data?.digest && (
          <Card>
            <Stack direction="row" align="center" gap="xs">
              <Icon name="coach" size={theme.sizes.iconCaption} tone="brand" />
              <AppText variant="eyebrow" tone="brand">
                Your week
              </AppText>
            </Stack>
            <MarkdownText bodyVariant="bodyRelaxed">{digestLines(state.data.digest)}</MarkdownText>
          </Card>
        )}
        {m && training && (
          <>
            <Card>
              <Stack direction="row" align="center" gap="xs">
                <Icon name="upper" size={theme.sizes.iconCompact} tone="brand" />
                <AppText variant="subheading">Training</AppText>
              </Stack>
              <Stack direction="row" align="baseline" gap="md">
                <AppText variant="metric" style={{ fontVariant: ['tabular-nums'] }}>
                  {training.value}
                </AppText>
                <AppText variant="caption" tone="muted">
                  {training.caption}
                </AppText>
              </Stack>
              <AppText variant="caption" tone="muted">
                {m.training.volumeChangePct == null
                  ? 'First week of data — nothing to compare it against yet'
                  : `${m.training.volumeChangePct >= 0 ? '+' : ''}${Math.round(m.training.volumeChangePct)}% on ${metricValue(m.training.priorVolumeKg, 'kg')} (${plural(m.training.priorSessions ?? 0, 'session', 'sessions')})`}
              </AppText>
              <BarChart
                label="Weekly training volume"
                height={theme.sizes.weekVolumeChart}
                // chart.js: tickLength 8 + padding 3 under the bars, at regular weight.
                labelGap={11}
                labelWeight="400"
                yAxis
                tickCount={4}
                formatTick={volumeTickLabel}
                bars={m.training.byDay.map((d) => ({
                  label: weekdayInitial(d.date),
                  accessibleLabel: weekdayName(d.date),
                  value: d.volumeKg,
                  colors: [theme.colors.brand],
                }))}
              />
            </Card>
            <AppText variant="subheading">Recovery</AppText>
            <Grid columns={2} gap="sm">
              {(
                ['readiness', 'sleepScore', 'sleepHours', 'hrv', 'stressHighMinutes'] as const
              ).map((key) => {
                const metric = m[key];
                const unit =
                  key === 'sleepHours'
                    ? 'h'
                    : key === 'hrv'
                      ? 'ms'
                      : key === 'stressHighMinutes'
                        ? 'm'
                        : '';
                const decimals = key === 'sleepHours' ? 1 : 0;
                const delta = weekDelta(metric.week, metric.priorWeek, {
                  unit,
                  decimals,
                  higherIsBetter: key !== 'stressHighMinutes',
                });
                return (
                  <WeekMetricTile
                    key={key}
                    label={
                      {
                        readiness: 'Readiness',
                        sleepScore: 'Sleep score',
                        sleepHours: 'Sleep',
                        hrv: 'HRV',
                        stressHighMinutes: 'High stress',
                      }[key]
                    }
                    valueText={fixedValue(metric.week, decimals)}
                    unit={unit}
                    delta={delta.text}
                    deltaColor={
                      delta.cue === 'good'
                        ? theme.progress.trendUp
                        : delta.cue === 'bad'
                          ? theme.tones.checkin.foreground
                          : undefined
                    }
                    note={
                      key === 'hrv' && metric.source === 'body-metrics'
                        ? 'From daytime readings'
                        : undefined
                    }
                    days={metric.byDay}
                  />
                );
              })}
            </Grid>
            {!!m.prs.length && (
              <Card>
                <Stack direction="row" align="center" gap="xs">
                  <Icon name="trophy" size={theme.sizes.iconCompact} tone="brand" />
                  <AppText variant="subheading">Personal records</AppText>
                </Stack>
                {m.prs.map((pr) => (
                  <Stack key={pr.exerciseName} direction="row" justify="space-between">
                    <AppText variant="caption" style={{ flex: 1 }}>
                      {pr.exerciseName}
                    </AppText>
                    <AppText variant="caption">{prDetail(pr, unitOfLift(pr.exerciseName))}</AppText>
                  </Stack>
                ))}
              </Card>
            )}
            {!!m.muscleSets.length && (
              <Card>
                <Stack direction="row" justify="space-between" align="baseline">
                  {/* weekly-muscle-sets-card.tsx: text-xs font-semibold uppercase tracking-widest. */}
                  <AppText variant="cardTitle" tone="muted" accessibilityRole="header" style={{ flex: 1 }}>
                    {`Muscle volume ${when}`}
                  </AppText>
                  <AppText variant="micro" tone="muted" style={{ fontWeight: '400' }}>
                    {muscleVolumeCaption(weekMuscleRows(m.muscleSets))}
                  </AppText>
                </Stack>
                <MuscleVolumeFigure muscles={weekMuscleRows(m.muscleSets)} when={when} />
              </Card>
            )}
            <WeekTrends week={m.weekStart} when={when} />
          </>
        )}
      </HealthViewReady>
    </WorkoutLayout>
  );
}
function WeekTrends({ week, when }: { week: string; when: string }) {
  const state = useWorkoutResource(monthWindowSpec(week));
  const data = state.data;
  // The same rows the day review draws, over five weekly points against the four weeks before.
  const rows = data ? trendRowsFor({ points: data.weeks, priorAverages: data.priorAverages }) : [];
  // The current app draws nothing when no stat has a reading; Preview keeps the heading only
  // while the request is open or failed, so that state can still be retried.
  if (data && rows.length === 0) return null;
  return (
    <Stack gap="sm">
      <Stack direction="row" justify="space-between" align="center">
        <AppText variant="caption" tone="muted" style={{ fontWeight: '600', flex: 1 }}>
          Against the last four weeks
        </AppText>
        <StatusIndicator
          label="Four-week comparison"
          busy={state.loading}
          error={state.error}
          onRetry={state.refresh}
        />
      </Stack>
      {rows.map((row) => (
        <TrendRowCard
          key={row.spec.key}
          row={row}
          timeDomain={TREND_WEEK_TIME_DOMAIN}
          comparison="the last 4 weeks"
          absentLabel={`No reading ${when}`}
        />
      ))}
    </Stack>
  );
}
