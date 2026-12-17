import { plural } from '@trainingai/shared/format/plural';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { todayInTz } from '@trainingai/shared/date-utils';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { GroupCard } from '../components/GroupCard';
import { TrialOff } from '../components/TrialOff';
import { behaviourDaysSpec } from '../data/behaviour-trial';
import { FEEL_NOTE, feelGroupLines, feelLeftOut, feelView } from '../data/feel-score';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';

/**
 * Trial: your morning recovery answer set beside the readiness the app stored that day, from the 90 days the Behaviour
 * trials read. Only tapped answers count. It never works a score out, calls no answer right or wrong, and changes no score.
 */
export function FeelScoreTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('feel-against-score', today);
  const days = useTrialResource(behaviourDaysSpec, gate);
  const view = days.data ? feelView(days.data.days) : null;
  const empty = !!view && view.counted === 0;
  const shown = trialView({ gate, hasData: !!view, loading: days.loading, empty });
  const leftOut = view ? feelLeftOut(view) : [];
  return (
    <PageLayout
      title="Feel against score"
      subtitle="Trial · last 90 days"
      onBack={onBack}
      actions={gate === 'on' ? <StatusIndicator label="Feel against score" busy={days.loading} error={days.data ? days.error : null} onRetry={days.refresh} /> : undefined}
    >
      <TabPanel refreshing={days.refreshing} onRefresh={gate === 'on' ? days.refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' || !view ? (
            <StateCard
              error
              title="Couldn’t load your mornings"
              message="Check your connection and try again."
              action="Retry"
              loading={days.refreshing}
              onAction={days.refresh}
            />
          ) : empty ? (
            <>
              <StateCard title="No tapped morning answers yet" message="Once you have tapped your recovery in the morning check-in on some days, they are set beside your readiness here." />
              {leftOut.map((line) => (
                <AppText key={line} tone="muted">{line}</AppText>
              ))}
            </>
          ) : (
            <>
              <AppText tone="muted">{`${plural(view.counted, 'morning', 'mornings')} with a tapped answer.`}</AppText>
              {view.groups
                .filter((g) => g.days > 0)
                .map((g) => {
                  const lines = feelGroupLines(g);
                  return <GroupCard key={g.group} title={lines.title} count={lines.count} lines={lines.lines} label={lines.label} />;
                })}
              {leftOut.map((line) => (
                <AppText key={line} tone="muted">{line}</AppText>
              ))}
              <AppText variant="caption" tone="muted">{FEEL_NOTE}</AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
