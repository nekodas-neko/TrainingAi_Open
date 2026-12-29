import { useState } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { AppText, Card, PageLayout, SegmentedControl, Skeleton, Stack, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { GroupCard } from '../components/GroupCard';
import { ReadFailedCard } from '../components/ReadFailedCard';
import { TrialOff } from '../components/TrialOff';
import { BOUNDARY_TEXT, CAUSE_LINE, TIME_LABEL, bestTime, groupLines } from '../data/best-time';
import { bandLines, leftOutText, liftingSessionsSpec, readinessLifts } from '../data/readiness-lifts';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';

const TABS = [
  { label: 'Readiness', value: 'readiness' },
  { label: 'Start time', value: 'time' },
  { label: 'Weekday', value: 'weekday' },
] as const;
type Tab = (typeof TABS)[number]['value'];
export const FEW_SESSIONS_LINE = 'With only a few sessions in a group, a difference can mislead.';

/**
 * Trial: the lifting sessions of the last 180 days grouped three ways, by that morning's readiness, by start time
 * and by weekday, each group with its count, strength against the person's own usual and set heart rate. One
 * read serves all three. Association only, said on the screen.
 */
export function LiftFactorsTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('lift-factors', today);
  const read = useTrialResource(liftingSessionsSpec, gate);
  const [tab, setTab] = useState<Tab>('readiness');
  const readiness = read.data ? readinessLifts(read.data.sessions, today) : null;
  const times = read.data ? bestTime(read.data.sessions, today, timezone) : null;
  const shown = trialView({ gate, hasData: !!readiness, loading: read.loading, empty: false });
  const leftOut = readiness ? leftOutText(readiness) : null;
  const headline = (title: string, count: string) => (
    <Card accessible accessibilityLabel={`${title} ${count}.`}>
      <AppText variant="heading">{title}</AppText>
      <AppText variant="caption" tone="muted">{count}</AppText>
    </Card>
  );
  return (
    <PageLayout
      title="What moves my lifts"
      subtitle="Trial · last 180 days"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="What moves my lifts" busy={read.loading} error={readiness ? read.error : null} onRetry={read.refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={read.refreshing} onRefresh={gate === 'on' ? read.refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' || !readiness || !times ? (
            <ReadFailedCard failure={read.error} title="Couldn’t load your sessions" loading={read.refreshing} onRetry={read.refresh} />
          ) : (
            <>
              <SegmentedControl label="Group by" options={TABS} value={tab} onChange={setTab} />
              {tab === 'readiness' ? (
                <>
                  {headline(readiness.sentence, `${plural(readiness.liftingDays, 'lifting day', 'lifting days')} in the last 180 days`)}
                  {readiness.groups.map((g) => {
                    const b = bandLines(g);
                    return <GroupCard key={g.group} title={b.title} count={plural(g.days, 'day', 'days')} lines={b.lines} label={b.label} />;
                  })}
                  {leftOut ? <AppText tone="muted">{leftOut}</AppText> : null}
                </>
              ) : (
                <>
                  {headline(CAUSE_LINE, `${plural(times.sessions, 'completed session', 'completed sessions')} in the last 180 days`)}
                  {(tab === 'time'
                    ? times.byTime.map((g) => ({ key: g.group, days: g.days, ...groupLines(TIME_LABEL[g.group], g) }))
                    : times.byWeekday.map((g) => ({ key: g.group, days: g.days, ...groupLines(g.group, g) }))
                  ).map((b) => (
                    <GroupCard key={b.key} title={b.title} count={plural(b.days, 'session', 'sessions')} lines={b.lines} label={b.label} />
                  ))}
                </>
              )}
              <AppText variant="caption" tone="muted">{FEW_SESSIONS_LINE}</AppText>
              <AppText variant="caption" tone="muted">
                {tab === 'readiness'
                  ? `Each lifting day is placed in the readiness band of that morning’s score: High is 70 and over, Moderate 50 to 69, Low under 50. Lifts are the average of your session’s estimated one-rep maxes against your own usual for each exercise. A group needs at least 5 days before a figure is shown. This shows what happened, not what causes it. Nothing in the app reads it.`
                  : `${tab === 'time' ? `Time of day is when the session started, in your time zone: ${BOUNDARY_TEXT}.` : 'Weekdays run Monday to Sunday.'} Lifts are the average of your session’s estimated one-rep maxes against your own usual for each exercise. A group needs at least 5 sessions before a figure is shown. ${CAUSE_LINE} Nothing in the app reads it.`}
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
