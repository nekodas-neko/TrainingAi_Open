import { useState } from 'react';
import { formatDateDisplay, todayInTz } from '@trainingai/shared/date-utils';
import { formatCount } from '@trainingai/shared/format/number';
import { formatDistanceKm, formatHoursMinutes } from '@trainingai/shared/format/units';
import {
  AppButton,
  AppText,
  BarChart,
  Card,
  Grid,
  MetricTile,
  PageLayout,
  SegmentedControl,
  Skeleton,
  Stack,
  StatusIndicator,
  TabPanel,
} from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { ComparisonLines } from '../components/ComparisonLines';
import { FigureRow } from '../components/FigureRow';
import { GroupCard } from '../components/GroupCard';
import { ReadFailedCard } from '../components/ReadFailedCard';
import { TrialOff } from '../components/TrialOff';
import { BEST_EFFORT_DAYS, BEST_EFFORT_NOTE, NO_EFFORT_MESSAGE, ladder } from '../data/best-efforts';
import { RACE_METHOD, raceRunsSpec, raceTimes } from '../data/race-trial';
import { ROUTE_NOTE, groupTitle, leftOutLines as routeLeftOut, repeatLine, routeRepeats } from '../data/route-repeats';
import { MILEAGE_NOTE, changeText, mileageSummary, weekRow, weeklyMileage } from '../data/run-mileage';
import { MIN_PACING_KM, PACING_NOTE, PACING_RUNS, leftOutLines as pacingLeftOut, runLine, runPacing, summary } from '../data/run-pacing';
import { TIME_CLIMB_NOTE, climbText, timeClimbSummary, timeText, weeklyTimeClimb } from '../data/run-time-climb';
import { spokenCard } from '../data/spoken';
import { trialView } from '../data/trial-state';
import { useTrialGateWithRetry } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';

const TABS = [
  { label: 'Weeks', value: 'weeks' as const },
  { label: 'Bests', value: 'bests' as const },
  { label: 'Each run', value: 'each' as const },
];
export const BAR_WEEKS = 8;
const tabular = { fontVariant: ['tabular-nums' as const] };

type Logs = NonNullable<ReturnType<typeof raceRunsSpec.schema.parse>>['activityLogs'];

/**
 * Trial: your runs by week, the best times you ran beside the ones predicted from them, and each run's pacing and
 * repeats of the same route. All three tabs come from the one read of the last 90 days of runs, so there is nothing
 * to read or skip when a tab changes. Read-only; nothing in training changes.
 */
export function RunsTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const { gate, retry } = useTrialGateWithRetry('runs', today);
  const runs = useTrialResource(raceRunsSpec, gate);
  const [tab, setTab] = useState<(typeof TABS)[number]['value']>('weeks');
  const [everyWeek, setEveryWeek] = useState(false);
  const logs = runs.data?.activityLogs ?? null;
  const shown = trialView({ gate, hasData: !!logs, loading: runs.loading, empty: false });
  const subtitle = tab === 'weeks' ? `Trial · last ${BAR_WEEKS} weeks` : tab === 'bests' ? `Trial · last ${BEST_EFFORT_DAYS} days` : 'Trial · pacing and same routes';
  return (
    <PageLayout
      title="Runs"
      subtitle={subtitle}
      onBack={onBack}
      actions={gate === 'on' ? <StatusIndicator label="Runs" busy={runs.loading} error={logs ? runs.error : null} onRetry={runs.refresh} /> : undefined}
    >
      <TabPanel refreshing={runs.refreshing} onRefresh={gate === 'on' ? runs.refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' || !logs ? (
            <ReadFailedCard title="Couldn’t load your runs" loading={runs.refreshing} onRetry={gate === 'failed' ? retry : runs.refresh} />
          ) : (
            <>
              <SegmentedControl label="What about your runs" value={tab} options={TABS} onChange={setTab} />
              <Stack key={tab} gap="lg">
                {tab === 'weeks' ? weeks(logs) : tab === 'bests' ? bests(logs) : eachRun(logs)}
              </Stack>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );

  function weeks(rows: Logs) {
    const mileage = weeklyMileage(rows, today);
    const climb = weeklyTimeClimb(rows, today);
    if (!climb.some((week) => week.runs > 0))
      return <AppText tone="muted">{`No run in the last ${mileage.length} weeks. Record a run, or let one sync in, and each week shows here.`}</AppText>;
    const [now] = mileage;
    const [thisWeek] = climb;
    const partial = (have: number) => (have === 0 ? (thisWeek.runs === 0 ? 'no runs yet' : 'not recorded') : have < thisWeek.runs ? `${have} of ${thisWeek.runs} runs` : 'this week');
    return (
      <>
        <Grid columns={3} gap="sm">
          <MetricTile compact label="Distance" value={now.runs === 0 ? null : formatDistanceKm(now.km)} caption={partial(now.runs)} />
          <MetricTile compact label="Time" value={thisWeek.minutes === null ? null : formatHoursMinutes(thisWeek.minutes)} caption={partial(thisWeek.timedRuns)} />
          <MetricTile compact label="Climb" value={thisWeek.climbM === null ? null : `${formatCount(thisWeek.climbM)} m`} caption={partial(thisWeek.climbRuns)} />
        </Grid>
        <AppText tone="muted">{`${timeClimbSummary(climb)} ${mileageSummary(mileage)}`}</AppText>
        <Card>
          <AppText variant="heading">{`Last ${BAR_WEEKS} weeks`}</AppText>
          <BarChart
            label={`Distance by week, last ${BAR_WEEKS} weeks`}
            unit="km"
            height={theme.sizes.weekVolumeChart}
            yAxis
            bars={mileage
              .slice(0, BAR_WEEKS)
              .reverse()
              .map((week) => ({
                spokenValue: week.allRuns > 0 && week.runs === 0 ? 'distance not recorded' : undefined,
                label: `${Number(week.weekStart.slice(8))}/${Number(week.weekStart.slice(5, 7))}`,
                accessibleLabel: `Week of ${formatDateDisplay(week.weekStart, 'short')}`,
                value: week.km,
                colors: [theme.colors.brand],
              }))}
          />
          <AppButton
            title={everyWeek ? 'Hide the weeks' : `Show all ${mileage.length} weeks`}
            variant="surface"
            accessibilityState={{ expanded: everyWeek }}
            onPress={() => setEveryWeek(!everyWeek)}
          />
          {everyWeek ? (
            <Stack gap="md">
              {mileage.map((week, index) => {
                const row = weekRow(week, index === 0);
                const change = changeText(week);
                const extra = week.allRuns === 0 ? [] : [timeText(climb[index]), climbText(climb[index])];
                return (
                  <FigureRow
                    key={row.key}
                    title={row.title}
                    lines={[row.figures, ...(change ? [change] : []), ...extra]}
                    label={spokenCard(row.label, ...extra)}
                  />
                );
              })}
            </Stack>
          ) : null}
        </Card>
        <AppText variant="caption" tone="muted">{MILEAGE_NOTE}</AppText>
        <AppText variant="caption" tone="muted">{TIME_CLIMB_NOTE}</AppText>
      </>
    );
  }

  function bests(rows: Logs) {
    const rungs = ladder(rows, today);
    const predicted = raceTimes(rows, today);
    return (
      <>
        {rungs.every((rung) => rung.efforts === 0) ? (
          <AppText tone="muted">{NO_EFFORT_MESSAGE}</AppText>
        ) : (
          <>
            {rungs.map((rung) => (
              <GroupCard key={rung.key} title={`${rung.label} · done`} count={rung.count} lines={rung.lines} label={`Done. ${rung.spoken}`} />
            ))}
            <AppText variant="caption" tone="muted">{BEST_EFFORT_NOTE}</AppText>
          </>
        )}
        {predicted.kind === 'none' ? (
          <AppText tone="muted">{predicted.message}</AppText>
        ) : (
          <>
            <Card>
              <AppText variant="heading">Predicted race times</AppText>
              <Stack gap="md">
                {predicted.races.map((race) => (
                  <FigureRow
                    key={race.key}
                    title={`${race.label} · predicted`}
                    value={race.time}
                    lines={[race.pace]}
                    label={`Predicted. ${race.label}: ${race.time}, ${race.pace}`}
                  />
                ))}
              </Stack>
              <Stack gap="xs" accessible accessibilityLabel={spokenCard('From your best recent run', predicted.runText, formatDateDisplay(predicted.run.date, 'short'), predicted.skippedNote)}>
                <AppText variant="eyebrow" tone="muted">From your best recent run</AppText>
                <AppText variant="label">{predicted.runText}</AppText>
                <AppText variant="caption" tone="muted">{formatDateDisplay(predicted.run.date, 'short')}</AppText>
                {predicted.skippedNote ? <AppText variant="caption" tone="muted">{predicted.skippedNote}</AppText> : null}
              </Stack>
            </Card>
            <Card>
              <AppText variant="heading">Pace by training zone</AppText>
              <ComparisonLines lines={predicted.zones.map((zone) => ({ label: `${zone.label} · ${zone.effort}`, text: zone.pace }))} />
            </Card>
            <AppText variant="caption" tone="muted">{RACE_METHOD}</AppText>
          </>
        )}
      </>
    );
  }

  function eachRun(rows: Logs) {
    const pacing = runPacing(rows, today);
    const total = summary(pacing);
    const routes = routeRepeats(rows, today);
    return (
      <>
        <Stack key="pacing" gap="lg">
          {pacing.considered === 0 ? (
            <AppText tone="muted">{`No run of ${MIN_PACING_KM} km or more in the last ${BEST_EFFORT_DAYS} days, so there is no pacing to show.`}</AppText>
          ) : (
            <>
              <GroupCard title="First half against second half" count={total.count} lines={total.lines} label={total.label} />
              {pacing.runs.length > 0 ? (
                <Card>
                  <AppText variant="heading">Each run</AppText>
                  <AppText variant="caption" tone="muted">{`Newest first, your last ${PACING_RUNS} at most`}</AppText>
                  <Stack gap="md">
                    {pacing.runs.map((run) => {
                      const line = runLine(run);
                      return <FigureRow key={line.key} title={line.title} lines={line.lines} label={line.label} />;
                    })}
                  </Stack>
                </Card>
              ) : null}
              {pacingLeftOut(pacing).map((line) => (
                <AppText key={line} tone="muted">{line}</AppText>
              ))}
              <AppText variant="caption" tone="muted">{PACING_NOTE}</AppText>
            </>
          )}
        </Stack>
        <Stack key="routes" gap="lg">
          <AppText variant="heading">Same route</AppText>
          {routes.considered === 0 ? (
            <AppText tone="muted">{`No run in the last ${BEST_EFFORT_DAYS} days to compare by route.`}</AppText>
          ) : (
            <>
              {routes.groups.length === 0 ? (
                <AppText tone="muted">No repeated route yet. A route shows here once two runs start and finish in the same places and are about the same length.</AppText>
              ) : (
                routes.groups.map((group) => {
                  const head = groupTitle(group);
                  return (
                    <Card key={group.runs[0].key}>
                      <Stack gap="xs" accessible accessibilityLabel={head.label}>
                        <AppText variant="heading" style={tabular}>{head.title}</AppText>
                        <AppText variant="caption" tone="muted">{group.summary}</AppText>
                      </Stack>
                      <Stack gap="md">
                        {group.runs.map((run) => {
                          const line = repeatLine(run);
                          return <FigureRow key={line.key} title={line.title} lines={line.lines} label={line.label} />;
                        })}
                      </Stack>
                    </Card>
                  );
                })
              )}
              {routeLeftOut(routes).map((line) => (
                <AppText key={line} tone="muted">{line}</AppText>
              ))}
              <AppText variant="caption" tone="muted">{ROUTE_NOTE}</AppText>
            </>
          )}
        </Stack>
      </>
    );
  }
}
