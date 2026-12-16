import { useState } from 'react';
import { spokenCard, spokenRow } from '../data/spoken';
import { Share } from 'react-native';
import { todayInTz } from '@trainingai/shared/date-utils';
import {
  AppButton,
  AppText,
  Card,
  Grid,
  MetricTile,
  PageLayout,
  SegmentedControl,
  Skeleton,
  Stack,
  StateCard,
  StatusIndicator,
  TabPanel,
} from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { sleepSpec } from '../../health/data/models';
import { calendarSpec, programSpec, recordsSpec } from '../../workouts/data/models';
import { streakRestGapFor } from '@trainingai/shared/workout/day-streak';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { monthFigures, monthReviewFor, monthReviewSpec, monthRows, monthShareText, monthWindow, type MonthChoice } from '../data/month-trial';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { yearRowsSpec } from '../data/year-rows';
import { TrialOff } from '../components/TrialOff';

const LONGEST_STREAK_NOTE =
  'Longest streak counts the days from first to last session inside the month, with the rest days your schedule allows between them, as Home counts.';

/**
 * Trial: this month so far, or last month, in a few figures, with a Share button for a short text.
 * Reads what the app already reads; a figure the phone cannot read for the month is left off.
 */
export function YourMonthTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const workout = useWorkoutContext();
  const { timezone } = workout;
  const today = todayInTz(timezone);
  const gate = useTrialGate('your-month', today);
  const [choice, setChoice] = useState<MonthChoice>('current');
  const current = monthWindow(today, 'current');
  const previous = monthWindow(today, 'previous');
  const window = choice === 'current' ? current : previous;
  const calendar = useTrialResource(calendarSpec(window.year, window.month), gate);
  const body = useTrialResource(yearRowsSpec(today), gate);
  const sleep = useTrialResource(sleepSpec(today), gate);
  const records = useTrialResource(recordsSpec, gate);
  // Volume and PRs for the month on screen; an older server answers the year, which is dropped, not shown.
  const review = useTrialResource(monthReviewSpec(window), gate);
  // The active program's schedule sets how many rest days a streak may span, as on Home.
  const programs = useTrialResource(programSpec, gate);
  const schedule = programs.data?.programs.find((p) => p.id === workout.catalog?.program?.id)?.schedule ?? null;
  const figures = calendar.data
    ? monthFigures({
        window,
        trainedDays: calendar.data.trainedDays,
        // A failed read (null) leaves its figure off; it is not read as no days.
        bodyRows: body.data?.measuredOverview ?? null,
        sleepNights: sleep.data ?? null,
        records: records.data?.records ?? null,
        review: monthReviewFor(window, review.data),
        timezone,
        maxRestGap: streakRestGapFor(schedule as Parameters<typeof streakRestGapFor>[0]),
      })
    : null;
  const rows = figures ? monthRows(figures) : [];
  const shown = trialView({ gate, hasData: !!figures, loading: calendar.loading, empty: !!figures && figures.sessions === 0 });
  const someMissing =
    gate === 'on' && ((!body.data && !body.loading) || (!records.data && !records.loading && window.choice === 'current') || (!sleep.data && !sleep.loading && window.choice === 'current'));
  const refresh = () => {
    calendar.refresh();
    body.refresh();
    sleep.refresh();
    records.refresh();
    review.refresh();
  };
  return (
    <PageLayout
      title="Your month"
      subtitle="Trial · this month and last"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator
            label="Your month"
            busy={calendar.loading}
            error={calendar.data ? calendar.error : null}
            onRetry={refresh}
          />
        ) : undefined
      }
    >
      <TabPanel refreshing={calendar.refreshing} onRefresh={gate === 'on' ? refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : (
            <>
              <SegmentedControl
                label="Month"
                value={choice}
                onChange={setChoice}
                options={[
                  { label: `${current.name} so far`, value: 'current' },
                  { label: previous.name, value: 'previous' },
                ]}
              />
              {shown === 'loading' ? (
                <Card>
                  <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
                </Card>
              ) : shown === 'failed' || !figures ? (
                <StateCard
                  error
                  title="Couldn’t load your month"
                  message="Check your connection and try again."
                  action="Retry"
                  loading={calendar.refreshing}
                  onAction={refresh}
                />
              ) : shown === 'empty' ? (
                <StateCard
                  title={`No sessions in ${window.name}`}
                  message="Finish a workout and the month’s figures will show here."
                />
              ) : (
                <>
                  <Card
                    accessible
                    accessibilityLabel={spokenCard(
                      window.choice === 'current' ? `${window.name} so far` : window.name,
                      ...rows.map((row) => spokenRow(row.label, row.value)),
                      LONGEST_STREAK_NOTE,
                      someMissing ? 'A figure the phone could not read is left off' : null,
                    )}
                  >
                    <AppText variant="heading">{window.choice === 'current' ? `${window.name} so far` : window.name}</AppText>
                    <Grid columns={2}>
                      {rows.map((row) => (
                        <MetricTile key={row.key} label={row.label} value={row.value} />
                      ))}
                    </Grid>
                    <AppText variant="caption" tone="muted">
                      {LONGEST_STREAK_NOTE}
                      {someMissing ? ' A figure the phone could not read is left off.' : ''}
                    </AppText>
                  </Card>
                  <AppButton
                    title="Share this month"
                    variant="surface"
                    onPress={() => void Share.share({ message: monthShareText(window, figures) }).catch(() => undefined)}
                  />
                </>
              )}
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
