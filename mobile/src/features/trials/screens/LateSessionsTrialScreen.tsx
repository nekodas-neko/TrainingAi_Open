import { todayInTz } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { AppText, Card, PageLayout, Skeleton, Stack, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { sleepSpec } from '../../health/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { GroupCard } from '../components/GroupCard';
import { TrialOff } from '../components/TrialOff';
import { NIGHTS, lateLeftOutLines, lateSessions, sessionGapLines } from '../data/late-sessions';
import { liftingReadSpec } from '../data/shared-reads';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { WEEK_NIGHTS_QUERY } from '../data/weekday-weekend';
import { ReadFailedCard } from '../components/ReadFailedCard';
import { HRV_GLOSS } from '../data/terms';

/**
 * Trial: the last 56 nights grouped by the gap from the end of that evening's last lifting session to the sleep
 * start, with each group's nights, time to fall asleep, sleep hours, lowest heart rate and HRV.
 */
export function LateSessionsTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('late-sessions', today);
  const lifts = useTrialResource(liftingReadSpec, gate);
  const sleep = useTrialResource({ ...sleepSpec(today), query: { to: today, ...WEEK_NIGHTS_QUERY } }, gate);
  // Both reads are needed: a night grouped without its sessions would read as "no session".
  const result = lifts.data && sleep.data ? lateSessions(lifts.data.sessions, sleep.data, today, timezone) : null;
  const busy = lifts.loading || sleep.loading;
  const shown = trialView({ gate, hasData: !!result, loading: busy, empty: false });
  const leftOut = result ? lateLeftOutLines(result) : [];
  const refresh = () => {
    lifts.refresh();
    sleep.refresh();
  };
  return (
    <PageLayout
      title="Late sessions and sleep"
      subtitle={`Trial · last ${NIGHTS} nights`}
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Late sessions and sleep" busy={busy} error={result ? (lifts.error ?? sleep.error) : null} onRetry={refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={lifts.refreshing || sleep.refreshing} onRefresh={gate === 'on' ? refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' || !result ? (
            <ReadFailedCard
              title="Couldn’t load your nights"
              loading={lifts.refreshing || sleep.refreshing}
              onRetry={refresh}
            />
          ) : (
            <>
              {result.groups.map((g) => {
                const b = sessionGapLines(g);
                return <GroupCard key={g.group} title={b.title} count={plural(g.days, 'night', 'nights')} lines={b.lines} label={b.label} />;
              })}
              {leftOut.map((line) => (
                <AppText key={line} tone="muted">{line}</AppText>
              ))}
              <AppText variant="caption" tone="muted">
                {`The gap is from the end of the last lifting session that evening, from midday on, to when you fell asleep. A group needs at least 5 nights before a figure is shown. This shows what happened, not what causes it. Nothing in the app reads it. ${HRV_GLOSS}`}
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
