import { HealthResourceHeader } from './HealthResourceHeader';
import { useState } from 'react';
import { View } from 'react-native';
import { shiftDateStr, startOfWeekInTz, weekStartForDay } from '@trainingai/shared/date-utils';
import {
  AppText,
  Card,
  ConfirmationCard,
  Icon,
  LineChart,
  ListRow,
  HubCard,
  ProgressBar,
  Sheet,
  Stack,
} from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { weeklySpec } from '../../workouts/data/models';
import { WeeklyTrainingCard } from '../../progress/WeeklyTrainingCard';
import type { ResourceState } from '../../workouts/data/WorkoutResources';
import { useHealthClock } from '../data/HealthDataProvider';
import {
  activityHistorySpec,
  movementSpec,
  muscleSetsSpec,
  overviewSpec,
  trendsSpec,
} from '../data/models';
import {
  APPLY_PRIOR_DATA_PATH,
  activityCountLabel,
  activityRow,
  applyPriorDataBody,
  applyPriorDataConfirmLabel,
  applyPriorDataPrompt,
  PERIODIZATION_CAPTION,
  muscleVolumeCaption,
  showPeriodizationCaption,
  muscleVolumePhaseLine,
  movementRows,
  TREND_UNITS,
  trendSeries,
  trendTitleCaption,
  weekActivities,
} from '../data/training-view';
import { useReadableCueColor } from './RangeBar';
import { ActivityDetails, type HealthActivity } from './ActivityDetails';
import { PeriodizationRow } from './PeriodizationRow';
import { MuscleVolumeFigure } from './MuscleVolumeFigure';
import { TrainingCalendarCard } from './TrainingCalendarCard';
import { activityIcon, activityTypesSpec } from '../../activities/data/models';
import { useActivityLogs } from '../../activities/data/ActivityProvider';
import { useWorkoutAction } from '../../workouts/data/useWorkoutAction';
import { useWorkoutResources } from '../../workouts/data/WorkoutDataProvider';

function MovementCard() {
  const { today } = useHealthClock();
  const state = useWorkoutResource(movementSpec(shiftDateStr(today, -59), today));
  const { theme } = useTheme();
  const balance = movementRows(state.data?.muscles ?? []);
  return (
    <Card>
      <HealthResourceHeader title={'Movement balance'} state={state} refresh={state.refresh} />
      <AppText variant="caption" tone="muted">
        Last 60 days · share of your weighted sets
      </AppText>

      {state.data && balance.total === 0 && (
        <AppText variant="caption" tone="muted">
          No sets logged in the last 60 days
        </AppText>
      )}
      {state.data &&
        balance.total > 0 &&
        balance.rows.map((row) => {
          // One accent for the three patterns (they are categories, not a scale); "other" stays muted.
          const color = row.key === 'other' ? theme.colors.muted : theme.training.movement;
          return (
            <Stack key={row.key} gap="xs">
              <Stack direction="row" justify="space-between">
                <AppText variant="label">{row.label}</AppText>
                <AppText variant="caption" tone="muted">
                  {row.percent}
                  <AppText variant="caption" style={{ color, fontWeight: '600' }}>
                    {' '}
                    {row.sets}
                  </AppText>
                </AppText>
              </Stack>
              <ProgressBar value={row.fraction} color={color} />
            </Stack>
          );
        })}
    </Card>
  );
}

// The same state with nothing to report, so a second card on one request draws no second status.
function settledState(state: ResourceState): ResourceState {
  return { ...state, loading: false, refreshing: false, error: null };
}

// Duration and density over the last 14 days. The value axis, weekday names and the "N days
// missing" note are on, so a gap reads as a gap and the line reads against round values; only a
// reading with no neighbour gets a dot, as in the current app.
function TrendChartCard({
  title,
  units,
  series,
  color,
  state,
  refresh,
}: {
  title: string;
  units: { caption: string; spoken: string };
  series: NonNullable<ReturnType<typeof trendSeries>>;
  color: string;
  state: ResourceState;
  refresh: () => void;
}) {
  const { theme } = useTheme();
  const cueColor = useReadableCueColor();
  const { change } = series;
  // The title is the same header every card on the panel uses; the time frame and the missing-days
  // note ride in its caption, and the change since last week sits before the refresh status.
  return (
    <Card>
      <HealthResourceHeader
        title={title}
        caption={trendTitleCaption(series.missing)}
        state={state}
        refresh={refresh}
        trailing={
          change ? (
            <AppText
              variant="micro"
              tone={change.direction === 'same' ? 'muted' : undefined}
              style={[
                { marginLeft: theme.spacing.sm },
                change.direction === 'same'
                  ? null
                  : { color: cueColor(change.direction === 'up' ? 'good' : 'bad') },
              ]}
            >
              {change.text}
            </AppText>
          ) : undefined
        }
      />
      <AppText variant="caption" tone="muted">
        {units.caption}
      </AppText>
      <LineChart
        label={title}
        unit={units.spoken}
        points={series.points}
        axisLabels={series.axisLabels}
        color={color}
        fillColor={`${color}33`}
        fill
        readable
        yAxis
        niceBounds
        denseAxis
        dots="isolated"
        smooth
      />
    </Card>
  );
}

export function TrainingPanel({
  openPrograms,
  openDay,
  openWeek,
}: {
  openPrograms: () => void;
  openDay: (date: string) => void;
  openWeek: (week: string) => void;
}) {
  const { today, timezone } = useHealthClock();
  const { theme } = useTheme();
  const weekly = useWorkoutResource(weeklySpec);
  const muscles = useWorkoutResource(muscleSetsSpec);
  const phaseLine = muscleVolumePhaseLine(muscles.data?.phase);
  const overview = useWorkoutResource(overviewSpec);
  const resources = useWorkoutResources();
  const priorData = useWorkoutAction();
  const [applyingId, setApplyingId] = useState<string | null>(null);
  // "Use prior data" marks a baseline done, so it asks first (#4436).
  const [confirming, setConfirming] = useState<{ id: string; name: string } | null>(null);
  async function applyPriorData(sessionId: string) {
    setApplyingId(sessionId);
    await priorData.run(async () => {
      if (!resources) {
        throw new Error('Sign in to apply prior data.');
      }
      await resources.write('POST', APPLY_PRIOR_DATA_PATH, applyPriorDataBody(sessionId), [
        '/api/ai-periodization',
      ]);
      await resources.load(overviewSpec, true);
    });
    setApplyingId(null);
  }
  const activity = useWorkoutResource(activityHistorySpec);
  const activityTypes = useWorkoutResource(activityTypesSpec);
  const activityLogs = useActivityLogs(
    activity.data?.activityLogs ?? [],
    shiftDateStr(today, -29),
    today,
  );
  const thisWeek = weekActivities(activityLogs, startOfWeekInTz(timezone));
  const [selectedActivity, setSelectedActivity] = useState<HealthActivity | null>(null);
  const trends = useWorkoutResource(trendsSpec(today));
  const duration = trendSeries(trends.data?.trends, (day) => day.sessionDurationMin);
  const density = trendSeries(trends.data?.trends, (day) => day.workoutDensity);
  const phaseColors: Record<string, string> = theme.training.phases;
  return (
    <>
      <TrainingCalendarCard openDay={openDay} />
      <HubCard
        title="Week in review"
        subtitle="Last week's training, recovery and records"
        icon="calendarRange"
        tone="neutral"
        iconTile={false}
        onPress={() => openWeek(shiftDateStr(weekStartForDay(today), -7))}
      />
      {weekly.data && (
        <WeeklyTrainingCard
          readable
          data={weekly.data}
          header={<HealthResourceHeader title="Weekly volume" state={weekly} refresh={weekly.refresh} />}
        />
      )}
      {!weekly.data && (
        <HealthResourceHeader title="Weekly volume" state={weekly} refresh={weekly.refresh} />
      )}
      <Card>
        <HealthResourceHeader
          title={'AI periodization'}
          state={overview}
          refresh={overview.refresh}
          icon="coach"
        />
        {showPeriodizationCaption(overview.data?.sessions.length) && (
          <AppText variant="caption" tone="muted">
            {PERIODIZATION_CAPTION}
          </AppText>
        )}
        <Stack gap="sm">
          {overview.data?.sessions.map((session) => {
            return (
              <PeriodizationRow
                key={session.sessionId}
                session={session}
                phaseColors={phaseColors}
                busy={applyingId === session.sessionId && priorData.busy}
                disabled={priorData.busy}
                onOpen={openPrograms}
                onApplyPriorData={() =>
                  setConfirming({ id: session.sessionId, name: session.sessionName })
                }
              />
            );
          })}
        </Stack>
        {confirming && (
          <ConfirmationCard
            message={applyPriorDataPrompt(confirming.name)}
            confirmLabel={applyPriorDataConfirmLabel(confirming.name)}
            cancelLabel="Cancel"
            onCancel={() => setConfirming(null)}
            onConfirm={() => {
              const { id } = confirming;
              setConfirming(null);
              void applyPriorData(id);
            }}
          />
        )}
        {priorData.error && (
          <AppText variant="caption" tone="danger">
            {priorData.error}
          </AppText>
        )}
        {overview.data && !overview.data.sessions.length && (
          <AppText variant="caption" tone="muted">
            No AI dynamic program active
          </AppText>
        )}
      </Card>
      <Card>
        <HealthResourceHeader
          title={'Muscle volume this week'}
          state={muscles}
          refresh={muscles.refresh}
          caption={muscles.data?.muscles.length ? muscleVolumeCaption(muscles.data.muscles) : undefined}
        />
        {!!muscles.data?.muscles.length && phaseLine && (
          <AppText variant="caption" tone="muted">
            {phaseLine}
          </AppText>
        )}
        {!!muscles.data?.muscles.length && <MuscleVolumeFigure muscles={muscles.data.muscles} />}
        {muscles.data && !muscles.data.muscles.length && (
          <AppText variant="caption" tone="muted">
            No muscle volume recorded this week
          </AppText>
        )}
      </Card>
      <MovementCard />
      <Card padded={false}>
        <View style={{ paddingHorizontal: theme.spacing.lg, paddingVertical: theme.spacing.md }}>
          <HealthResourceHeader
            title="Activities this week"
            caption={thisWeek.length > 0 ? activityCountLabel(thisWeek.length) : undefined}
            state={activity}
            refresh={activity.refresh}
          />
        </View>
        {thisWeek.map((log, index) => {
          const row = activityRow(log);
          const icon = activityTypes.data?.activityTypes.find(
            (type) => type.id === log.activityType,
          )?.icon;
          return (
            <ListRow
              key={log.id}
              title={row.title}
              subtitle={row.subtitle}
              divider={index < thisWeek.length - 1}
              leading={<Icon name={activityIcon(icon ?? '')} tone="muted" />}
              trailing={
                row.facts.length ? (
                  <Stack gap="none" align="flex-end">
                    {row.facts.map((fact) => (
                      <AppText key={fact} variant="caption" tone="muted">
                        {fact}
                      </AppText>
                    ))}
                  </Stack>
                ) : undefined
              }
              onPress={() => setSelectedActivity(log)}
            />
          );
        })}
        {activity.data && !thisWeek.length && (
          <AppText
            variant="caption"
            tone="muted"
            style={{ textAlign: 'center', padding: theme.spacing.lg }}
          >
            No activities this week
          </AppText>
        )}
      </Card>
      <Sheet
        fullHeight
        visible={selectedActivity !== null}
        title={selectedActivity?.title ?? 'Activity'}
        onClose={() => setSelectedActivity(null)}
      >
        {selectedActivity && <ActivityDetails log={selectedActivity} />}
      </Sheet>
      {duration && (
        <TrendChartCard
          title="Session duration"
          units={TREND_UNITS.duration}
          series={duration}
          color={theme.colors.brand}
          state={trends}
          refresh={trends.refresh}
        />
      )}
      {density && (
        <TrendChartCard
          title="Workout density"
          units={TREND_UNITS.density}
          series={density}
          color={theme.scores.activity}
          // Both charts read one request: only the first carries its refresh status.
          state={duration ? settledState(trends) : trends}
          refresh={trends.refresh}
        />
      )}
      {!duration && !density && (
        <Card>
          <HealthResourceHeader title="Workout density" state={trends} refresh={trends.refresh} />
          {trends.data && (
            <AppText variant="caption" tone="muted">
              No workout density trends yet.
            </AppText>
          )}
        </Card>
      )}
    </>
  );
}
