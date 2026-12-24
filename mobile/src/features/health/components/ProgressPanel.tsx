import { storedPhaseName } from '@trainingai/shared/ai-periodization/status-labels';
import { HealthResourceHeader } from './HealthResourceHeader';
import { memo, useState } from 'react';
import { View } from 'react-native';
import Svg, { Line } from 'react-native-svg';
import type { StrengthMode } from '@trainingai/shared/health/strength-progress';
import {
  AppText,
  Card,
  ChipPicker,
  CompactToggle,
  Icon,
  Legend,
  ProgressBar,
  SeriesBarChart,
  Stack,
  StableContent,
} from '../../../shared/ui';
import { StrengthScreen } from '../../progress/StrengthScreen';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { useWeightUnitsByName } from '../../workouts/logging/WorkoutJournalProvider';
import { useHealthBody, useHealthClock, useHealthSelector } from '../data/HealthDataProvider';
import {
  correlationSpec,
  energySpec,
  goalsSpec,
  progressSpec,
  weightsSpec,
} from '../data/models';
import { formatDateDisplay } from '@trainingai/shared/date-utils';
import { TREND_VIEW_DESCRIPTION, TREND_VIEW_NOTE } from '@trainingai/shared/health/trend-view-notes';
import { HealthMetricCard } from './HealthMetricCard';
import { RestPrescriptionSummary } from './RestPrescriptionSummary';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import {
  STRENGTH_BAR_LABELLED_MARKERS,
  STRENGTH_BAR_MARKERS,
  STRENGTH_BAR_WIDTH,
  STRENGTH_MARKER_LABEL_WIDTH,
  goalCountText,
  goalRowLabel,
  goalsHint,
  lastTrainedSession,
  strengthDelta,
  strengthBarCaption,
  strengthBarColor,
  strengthBarKey,
  strengthBarState,
  strengthFillPct,
  strengthGroups,
  isWithheld,
  trendEmptyLine,
  effortBarDescription,
  type GoalKey,
} from '../progressPresentation';

const views = [
  { value: 'subjective-recovery', label: 'Recovery calibration' },
  { value: 'session-rpe', label: 'Session effort' },
  { value: 'rest-adherence', label: 'Rest discipline' },
  { value: 'recovery-vs-strength', label: 'Recovery vs strength' },
  { value: 'hrv-volume', label: 'HRV vs volume' },
  { value: 'bedtime-sleep', label: 'Bedtime vs sleep' },
  { value: 'meal-timing', label: 'Meals vs sleep' },
  { value: 'energy-balance', label: 'Fuelling vs strength' },
  { value: 'soreness-volume', label: 'Volume vs soreness' },
];
function TrendsCard() {
  const { theme } = useTheme();
  const [view, setView] = useState(views[0].value);
  const state = useWorkoutResource(correlationSpec(view));
  const data = state.data;
  const label = views.find((option) => option.value === view)?.label ?? 'Trend';
  const series = data?.series ?? [];
  const withheld = isWithheld(data);
  const sufficient = data !== null && !withheld && (data.hasSufficientData || series.length > 0);
  const framed = data === null || sufficient;
  return (
    <Card accent={theme.progress.trends}>
      <HealthResourceHeader title={'Trends'} state={state} refresh={state.refresh} />
      <ChipPicker
        label="Trend view"
        showLabel={false}
        horizontal
        solid
        options={views}
        value={view}
        onChange={(next) => next && setView(next)}
      />
      {TREND_VIEW_DESCRIPTION[view] && (
        <AppText variant="caption" tone="muted">
          {TREND_VIEW_DESCRIPTION[view]}
        </AppText>
      )}
      {/* The frame is sized for a chart only while there is one (or while it is still unknown);
          "Not enough data yet" takes its own height. Keyed so a view's earlier height is not kept. */}
      <StableContent
        key={framed ? 'chart' : 'empty'}
        loading={data === null && state.loading}
        frameHeight={
          framed
            ? theme.sizes.chartHeight + theme.sizes.touchTarget * 3 + theme.spacing.md * 3
            : undefined
        }
      >
        {data && !sufficient && (
          <>
            {!withheld && <AppText variant="heading">Not enough data yet</AppText>}
            {trendEmptyLine(data.insight) && (
              <AppText variant="caption" tone="muted">
                {trendEmptyLine(data.insight)}
              </AppText>
            )}
          </>
        )}
        {data && sufficient && (
          <>
            <AppText variant="label" numberOfLines={3}>
              {data.insight}
            </AppText>
            {series.length > 0 ? (
              <SeriesBarChart
                label={label}
                bars={series.map((point) => ({
                  label: formatDateDisplay(point.date, 'short'),
                  value: point.sessionLoad,
                  description: effortBarDescription(point),
                }))}
              />
            ) : (
              <HealthMetricCard
                title={label}
                chart={{ readable: true, gridlines: true, yAxis: true }}
                points={data.buckets.map((bucket) => ({
                  label: `${bucket.label} (n=${bucket.count})`,
                  value: bucket.avg,
                }))}
              />
            )}
            {view === 'rest-adherence' && <RestPrescriptionSummary sets={data.restSets} />}
          </>
        )}
      </StableContent>
      <Stack
        direction="row"
        align="flex-start"
        style={{
          borderRadius: theme.radii.control,
          backgroundColor: `${theme.colors.raised}80`,
          padding: theme.spacing.md,
        }}
      >
        <Icon name="info" tone="muted" size={14} style={{ marginTop: theme.spacing.xxs }} />
        <AppText variant="finePrint" tone="muted" style={{ flex: 1, fontWeight: '400' }}>
          Correlations need enough paired data points to be meaningful — keep logging workouts,
          sleep, meals and morning check-ins to unlock each view.
        </AppText>
      </Stack>
      {TREND_VIEW_NOTE[view] && (
        <AppText variant="finePrint" tone="muted">
          {TREND_VIEW_NOTE[view]}
        </AppText>
      )}
    </Card>
  );
}
function StrengthBar({ pct, color, state }: { pct: number; color: string; state: string }) {
  const { theme } = useTheme();
  return (
    <View style={{ width: STRENGTH_BAR_WIDTH }}>
      <View style={{ height: theme.sizes.strengthMarkerRow }}>
        {STRENGTH_BAR_LABELLED_MARKERS.map((marker) => (
          <AppText
            key={marker}
            variant="strengthMarker"
            tone="muted"
            numberOfLines={1}
            style={{
              position: 'absolute',
              bottom: 0,
              left: `${marker}%`,
              width: STRENGTH_MARKER_LABEL_WIDTH,
              marginLeft: -STRENGTH_MARKER_LABEL_WIDTH / 2,
              textAlign: 'center',
            }}
          >
            {marker}
          </AppText>
        ))}
      </View>
      <View style={{ height: theme.sizes.strengthBar }}>
        <View
          accessibilityRole="progressbar"
          accessibilityLabel={state}
          accessibilityValue={{ min: 0, max: 100, now: Math.round(pct) }}
          style={{
            height: '100%',
            borderRadius: theme.radii.pill,
            backgroundColor: theme.colors.raised,
            overflow: 'hidden',
          }}
        >
          <View
            style={{
              height: '100%',
              width: `${strengthFillPct(pct)}%`,
              backgroundColor: color,
              borderRadius: theme.radii.pill,
            }}
          />
        </View>
        {/* Dashed guides drawn as strokes: a one-sided dashed border renders solid on Android. They
            sit inside the bar's own box, so they stay on it whatever height the label row is. */}
        <Svg
          pointerEvents="none"
          width="100%"
          height="100%"
          style={{ position: 'absolute', left: 0, top: 0 }}
        >
          {STRENGTH_BAR_MARKERS.map((marker) => (
            <Line
              key={marker}
              x1={`${marker}%`}
              x2={`${marker}%`}
              y1={0}
              y2="100%"
              stroke={theme.colors.border}
              strokeWidth={1}
              strokeDasharray="3 3"
            />
          ))}
        </Svg>
      </View>
    </View>
  );
}
function StrengthWorkingCard() {
  const { theme } = useTheme();
  const [mode, setMode] = useState<StrengthMode>('working');
  const state = useWorkoutResource(weightsSpec);
  const exercises = state.data?.exercises ?? [];
  const unitOfLift = useWeightUnitsByName();
  const groups = strengthGroups(exercises, mode, (exercise) => unitOfLift(exercise.exercise));
  const lastSession = lastTrainedSession(exercises);
  return (
    <Card accent={theme.progress.strength}>
      <HealthResourceHeader
        title={'Estimated 1RM'}
        icon="workout"
        iconColor={theme.progress.strength}
        state={state}
        refresh={state.refresh}
      />
      <Stack direction="row" align="center" justify="space-between">
        <AppText variant="caption" tone="muted">
          Bar shows
        </AppText>
        <CompactToggle
          appearance="tint"
          accent={theme.progress.strength}
          label="Bar shows"
          options={[
            { label: 'Last set', value: 'working' },
            { label: 'Latest 1RM', value: 'latest' },
          ]}
          value={mode}
          onChange={setMode}
        />
      </Stack>

      {(state.data?.phaseName || lastSession) && (
        <Stack direction="row" align="center" wrap>
          {state.data?.phaseName && (
            <AppText variant="micro" style={{ color: theme.progress.strength }}>
              {storedPhaseName(state.data.phaseName)}
              {state.data.cycleLabel ? ` · ${state.data.cycleLabel}` : ''}
            </AppText>
          )}
          {lastSession && (
            <AppText variant="micro" tone="muted">
              Last: {lastSession}
            </AppText>
          )}
        </Stack>
      )}
      {groups.length > 0 && (
        <AppText variant="finePrint" tone="muted">
          {strengthBarCaption(mode)}
        </AppText>
      )}
      {/* strength-progress-card.tsx: groups space-y-5 (xl), heading mb-3 (md), rows space-y-4 (lg). */}
      <Stack gap="xl">
      {groups.map(({ session, rows }) => (
        <Stack key={session} gap="md">
          <AppText
            variant="micro"
            style={{ color: theme.progress.strength, textTransform: 'uppercase', letterSpacing: 0.6 }}
          >
            {session}
          </AppText>
          <Stack gap="lg">
          {rows.map(({ exercise, metric }) => {
            const delta = strengthDelta(metric, {
              trendUp: theme.progress.trendUp,
              trendDown: theme.progress.trendDown,
            });
            return (
              <Stack key={exercise.exercise} direction="row" align="center" gap="md">
                <Stack gap="none" style={{ flex: 1, minWidth: 0 }}>
                  <AppText variant="caption" numberOfLines={1}>
                    {exercise.exercise}
                  </AppText>
                  {exercise.date ? (
                    <AppText variant="micro" tone="muted" numberOfLines={1}>
                      {formatDateDisplay(exercise.date, 'short')}
                    </AppText>
                  ) : null}
                </Stack>
                <StrengthBar
                  pct={metric.pct}
                  color={strengthBarColor(metric.color, theme)}
                  state={strengthBarState(metric)}
                />
                <View style={{ width: theme.sizes.touchTarget + theme.spacing.xxxl, alignItems: 'flex-end' }}>
                  {/* strength-progress-card.tsx: text-xs font-bold leading-tight over a text-[9px] font-semibold delta. */}
                  <AppText
                    variant="strengthRowValue"
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.7}
                    style={{ fontVariant: ['tabular-nums'] }}
                  >
                    <AppText variant="strengthRowDelta" tone="muted">
                      Best{' '}
                    </AppText>
                    {metric.label}
                  </AppText>
                  {delta && (
                    <AppText
                      variant="strengthRowDelta"
                      style={{ color: delta.color, fontVariant: ['tabular-nums'] }}
                    >
                      {delta.text}
                    </AppText>
                  )}
                </View>
              </Stack>
            );
          })}
          </Stack>
        </Stack>
      ))}
      </Stack>
      {groups.length > 0 && <Legend decorative items={strengthBarKey(theme)} />}
      {state.data && !groups.length && (
        <AppText variant="caption" tone="muted">
          No strength readings yet
        </AppText>
      )}
    </Card>
  );
}
function GoalsCard() {
  const { theme } = useTheme();
  const body = useHealthBody();
  const { today } = useHealthClock();
  const bodyError = useHealthSelector((state) => state.bodyError);
  const goals = useWorkoutResource(goalsSpec);
  const progress = useWorkoutResource(progressSpec);
  const energy = useWorkoutResource(energySpec(today));
  const [view, setView] = useState<'today' | 'week'>('today');
  const weekly = view === 'week';
  const factor = weekly ? 7 : 1;
  const rows = [
    {
      label: 'Steps' as GoalKey,
      // Not recorded only once the source has answered, so a loading row never flashes it.
      ready: !!body,
      icon: 'legs' as const,
      value: weekly ? body?.weekToDate?.steps : body?.today?.steps,
      goal: goals.data?.stepsGoal != null ? goals.data.stepsGoal * factor : null,
    },
    {
      label: 'Calories' as GoalKey,
      // Not recorded only once the source has answered, so a loading row never flashes it.
      ready: !!body,
      icon: 'nutrition' as const,
      value: weekly ? body?.weekToDate?.calories : body?.today?.calories,
      goal:
        energy.data?.balance?.budgetKcal != null
          ? energy.data.balance.budgetKcal * factor
          : null,
    },
    {
      label: 'Water' as GoalKey,
      // Not recorded only once the source has answered, so a loading row never flashes it.
      ready: !!body,
      icon: 'water' as const,
      value: weekly ? body?.weekToDate?.waterMl : body?.today?.waterMl,
      goal: goals.data?.waterGoalMl != null ? goals.data.waterGoalMl * factor : null,
    },
    {
      label: 'Sleep' as GoalKey,
      // Not recorded only once the source has answered, so a loading row never flashes it.
      ready: !!progress.data,
      icon: 'moon' as const,
      value: weekly ? progress.data?.sleep.thisWeekHours : progress.data?.sleep.lastNightHours,
      goal: goals.data?.sleepGoalHours != null ? goals.data.sleepGoalHours * factor : null,
    },
    {
      label: 'Workouts' as GoalKey,
      // Not recorded only once the source has answered, so a loading row never flashes it.
      ready: !!progress.data,
      icon: 'workout' as const,
      value: progress.data
        ? weekly
          ? progress.data.workouts.completedThisWeek
          : progress.data.workouts.todayComplete
            ? 1
            : 0
        : null,
      goal: progress.data ? (weekly ? progress.data.workouts.scheduledThisWeek : 1) : null,
    },
  ];
  const visible = rows.filter((row) => row.ready && row.goal != null && row.goal > 0);
  const hint = rows.every((row) => row.ready)
    ? goalsHint(rows.filter((row) => !visible.includes(row)).map((row) => row.label))
    : null;
  return (
    <Card accent={theme.progress.goals.Steps}>
      <HealthResourceHeader
        title="Goals"
        state={{
          ...goals,
          loading: goals.loading || progress.loading || energy.loading,
          refreshing: goals.refreshing || progress.refreshing || energy.refreshing,
          error: goals.error ?? progress.error ?? energy.error,
        }}
        refresh={() => {
          goals.refresh();
          progress.refresh();
          energy.refresh();
        }}
        trailing={
          <CompactToggle
            appearance="pill"
            label="Goal period"
            options={[
              { label: 'Today', value: 'today' },
              { label: 'This week', value: 'week' },
            ]}
            value={view}
            onChange={setView}
          />
        }
      />

      {visible.map((row) => (
        <Stack key={row.label} gap="xs">
          <Stack direction="row" align="center" gap="sm">
            <Icon name={row.icon} size={14} color={theme.progress.goals[row.label]} />
            <AppText variant="label">{goalRowLabel(row.label)}</AppText>
          </Stack>
          <ProgressBar value={row.value != null ? row.value / row.goal! : 0} color={theme.progress.goals[row.label]} />
          <AppText variant="micro" tone="muted" style={{ fontVariant: ['tabular-nums'] }}>
            {goalCountText(row.label, row.value ?? null, row.goal!)}
          </AppText>
        </Stack>
      ))}
      {hint && (
        <AppText variant="finePrint" tone="muted">
          {hint}
        </AppText>
      )}
      {!visible.length &&
        goals.data &&
        progress.data &&
        body &&
        !bodyError &&
        !goals.error &&
        !progress.error && (
          <AppText variant="caption" tone="muted">
            No goals configured.
          </AppText>
        )}
    </Card>
  );
}
function ProgressPanelImpl() {
  return (
    <>
      <StrengthScreen section="trend" />
      <TrendsCard />
      <StrengthWorkingCard />
      <GoalsCard />
    </>
  );
}

/** No props, so a re-render of the Health screen does not reach it (#4790). */
export const ProgressPanel = memo(ProgressPanelImpl);
