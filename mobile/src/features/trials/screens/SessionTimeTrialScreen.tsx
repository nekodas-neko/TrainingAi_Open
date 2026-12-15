import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { todayInTz } from '@trainingai/shared/date-utils';
import { TrialOff } from '../components/TrialOff';
import { SESSIONS, hasSessions, liftLines, sessionTimeSpec, sessionTimeView } from '../data/session-time';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';

/**
 * Trial: where the time of your last 20 lifting sessions went (under load, resting between sets, between exercises,
 * everything else), with medians, and each lift's median rest beside its planned rest. Read-only; it advises nothing.
 */
export function SessionTimeTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const gate = useTrialGate('session-time', todayInTz(timezone));
  const read = useTrialResource(sessionTimeSpec, gate);
  const data = read.data ?? null;
  const shown = trialView({ gate, hasData: !!data, loading: read.loading, empty: !!data && !hasSessions(data) });
  const view = data ? sessionTimeView(data) : null;
  return (
    <PageLayout
      title="Where the session time goes"
      subtitle={`Trial · last ${SESSIONS} sessions`}
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Where the session time goes" busy={read.loading} error={data ? read.error : null} onRetry={read.refresh} />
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
          ) : shown === 'failed' || !data || !view ? (
            <StateCard
              error
              title="Couldn’t load your sessions"
              message="Check your connection and try again."
              action="Retry"
              loading={read.refreshing}
              onAction={read.refresh}
            />
          ) : shown === 'empty' ? (
            <StateCard title="No finished lifting session yet" message="Finish a lifting session and where its time went shows here." />
          ) : (
            <>
              <Card accessible accessibilityLabel={view.label}>
                <AppText variant="heading">Median session</AppText>
                <AppText variant="caption" tone="muted">{`${view.sessions} ${view.sessions === 1 ? 'session' : 'sessions'}`}</AppText>
                <Stack gap="xs">
                  {view.figures.map((f) => (
                    <Stack key={f.key} direction="row" justify="space-between">
                      <AppText variant="label">{f.label}</AppText>
                      <AppText style={{ fontVariant: ['tabular-nums'], flexShrink: 1, textAlign: 'right' }}>{f.text}</AppText>
                    </Stack>
                  ))}
                </Stack>
                {view.summary ? <AppText variant="caption" tone="muted">{view.summary}</AppText> : null}
              </Card>
              {data.lifts.length > 0 ? (
                <Card>
                  <AppText variant="heading">Rest by lift</AppText>
                  <AppText variant="caption" tone="muted">Median rest you took beside the rest your plan set</AppText>
                  <Stack gap="sm">
                    {liftLines(data.lifts).map((line) => (
                      <Stack key={line.key} gap="xs" accessible accessibilityLabel={line.label}>
                        <AppText variant="label">{line.name}</AppText>
                        <AppText variant="caption" style={{ fontVariant: ['tabular-nums'] }}>{line.text}</AppText>
                      </Stack>
                    ))}
                  </Stack>
                </Card>
              ) : null}
              {view.leftOut ? <AppText tone="muted">{view.leftOut}</AppText> : null}
              <AppText variant="caption" tone="muted">
                {`Each session’s time is its length less any pause. The medians are taken one at a time, so they do not add up to the total. A median needs at least 5 sessions, or 5 rests for a lift, before it is shown. The planned rest is the one saved with each set. This shows where the time went, not what it should be. Nothing in the app reads it.`}
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
