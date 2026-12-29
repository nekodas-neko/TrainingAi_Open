import { useState } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import { AppButton, AppText, Card, PageLayout, Skeleton, Stack, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { StepCalendarGrid } from '../components/StepCalendarGrid';
import { TrialOff } from '../components/TrialOff';
import { spokenCard, spokenRow } from '../data/spoken';
import { STEPS_DAYS, stepsView, summaryLine as sourcesSummary } from '../data/steps-sources';
import { ZERO_STEPS_RULE_WITH_TREADMILL } from '../data/weekday-weekend';
import {
  bandLine,
  bandsNote,
  calendarMonth,
  dayLabel,
  daySources,
  monthOf,
  shiftMonth,
  stepCalendar,
  stepCalendarLogsSpec,
  stepCalendarRowsSpec,
  summaryLine,
  LOG_DAYS,
} from '../data/step-calendar';
import { trialView } from '../data/trial-state';
import { useTrialGateWithRetry } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { ReadFailedCard } from '../components/ReadFailedCard';

/**
 * Trial: a month grid of daily step totals, each day shaded into one of five bands of your own range and named in words;
 * tapping a day says where its steps came from. A day's total is the one the steps goal counts. It sets no target and
 * gives no advice, and it changes no goal or score. Both reads are needed: a failed one is a failed screen, never a day
 * that looks like it had no treadmill steps.
 */
export function StepsTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const { gate, retry } = useTrialGateWithRetry('steps', today);
  const body = useTrialResource(stepCalendarRowsSpec(today), gate);
  const logs = useTrialResource(stepCalendarLogsSpec, gate);
  // The month on show; null is this month. Switching the Trial off unmounts the screen, so it is never kept.
  const [chosen, setChosen] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const rows = body.data?.measuredOverview;
  const calendar = rows && logs.data ? stepCalendar(rows, logs.data.activityLogs, today) : null;
  const reads = [body, logs];
  const busy = reads.some((r) => r.loading);
  const refreshing = reads.some((r) => r.refreshing);
  const refresh = () => reads.forEach((r) => r.refresh());
  const error = reads.find((r) => r.error)?.error ?? null;
  const shown = trialView({ gate, hasData: !!calendar, loading: busy, empty: !!calendar && calendar.basisDays === 0 });
  const month = calendar ? calendarMonth(calendar, chosen && chosen >= calendar.first && chosen <= calendar.last ? chosen : monthOf(today)) : null;
  // A day picked in another month is not shown under this one.
  const day = month?.days.find((d) => d.date === picked) ?? null;
  const sources = day && rows && logs.data ? daySources(rows, logs.data.activityLogs, day.date, today) : null;
  const last = rows && logs.data ? stepsView(rows, logs.data.activityLogs, today) : null;
  const recent = !last ? '' : last.withSteps === 0 ? `No steps in the last ${STEPS_DAYS} days.` : sourcesSummary(last);
  return (
    <PageLayout
      title="Steps"
      subtitle="Trial · one month at a time"
      onBack={onBack}
      actions={gate === 'on' ? <StatusIndicator label="Steps" busy={busy} error={calendar ? error : null} onRetry={refresh} /> : undefined}
    >
      <TabPanel refreshing={refreshing} onRefresh={gate === 'on' ? refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' || !calendar || !month ? (
            <ReadFailedCard failure={error}
              title="Couldn’t load your steps"
              loading={refreshing}
              onRetry={gate === 'failed' ? retry : refresh}
            />
          ) : shown === 'empty' ? (
            <AppText tone="muted">No steps recorded yet. Once steps are recorded, each day is shaded on a month grid here.</AppText>
          ) : (
            <>
              <Card>
                <Stack direction="row" justify="space-between" align="center">
                  <AppButton
                    title="Earlier month"
                    variant="surface"
                    disabled={month.month <= calendar.first}
                    onPress={() => setChosen(shiftMonth(month.month, -1))}
                  />
                  <AppButton
                    title="Later month"
                    variant="surface"
                    disabled={month.month >= calendar.last}
                    onPress={() => setChosen(shiftMonth(month.month, 1))}
                  />
                </Stack>
                <Stack accessible accessibilityLabel={spokenCard(summaryLine(month))}>
                  <AppText variant="heading">{month.title}</AppText>
                  <AppText variant="label">{summaryLine(month)}</AppText>
                </Stack>
                <StepCalendarGrid month={month} selected={picked} onPick={setPicked} />
                {day && sources ? (
                  <Stack gap="xs" accessible accessibilityLabel={spokenRow(dayLabel(day), sources)} accessibilityLiveRegion="polite">
                    <AppText variant="label">{dayLabel(day)}</AppText>
                    <AppText style={{ fontVariant: ['tabular-nums'] }}>{sources}</AppText>
                  </Stack>
                ) : (
                  <AppText tone="muted">Tap a day to see where its steps came from.</AppText>
                )}
                <AppText variant="caption" tone="muted">
                  Each day shows its steps and its band, 1 to 5. Today is left blank until it is over. A dash is a day with no steps recorded. A day counts the device’s steps plus the steps of logged treadmill sessions, as your steps goal does. {ZERO_STEPS_RULE_WITH_TREADMILL}
                </AppText>
                {month.beyondLogs ? (
                  <AppText variant="caption" tone="muted">
                    Treadmill sessions are read for the last {LOG_DAYS} days, so earlier days count the device’s steps only.
                  </AppText>
                ) : null}
              </Card>
              <Card accessible accessibilityLabel={spokenCard(`The last ${STEPS_DAYS} days`, recent)}>
                <AppText variant="label">{`The last ${STEPS_DAYS} days`}</AppText>
                <AppText variant="label">{recent}</AppText>
              </Card>
              <Card
                accessible
                accessibilityLabel={spokenCard('The bands', calendar.enough ? 'Your own range in five fifths of your days' : bandsNote(calendar), ...calendar.bands.map(bandLine))}
              >
                <AppText variant="heading">The bands</AppText>
                {calendar.enough ? (
                  <>
                    <AppText variant="caption" tone="muted">
                      Your own range, in five fifths of all the days with steps the app holds.
                    </AppText>
                    {calendar.bands.map((range) => (
                      <AppText key={range.band} variant="label">
                        {bandLine(range)}
                      </AppText>
                    ))}
                  </>
                ) : (
                  <AppText variant="caption" tone="muted">
                    {bandsNote(calendar)}
                  </AppText>
                )}
              </Card>
              <AppText variant="caption" tone="muted">
                A record only: it sets no target, changes no goal or score, and nothing in the app reads it.
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
