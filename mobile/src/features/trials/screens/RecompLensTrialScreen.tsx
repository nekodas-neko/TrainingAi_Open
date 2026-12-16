import { todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { GroupCard } from '../components/GroupCard';
import { TrialOff } from '../components/TrialOff';
import { RECOMP_EMPTY, RECOMP_NOTE, recomp, recompRowsSpec } from '../data/recomp-lens';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';

/**
 * Trial: weight, waist and (from a scale) fat-free mass and skeletal muscle over 8 and 12 weeks, side by side.
 * Reads the year of body rows the Tape trial reads and shows the readings' own change; it adds no derivation.
 */
export function RecompLensTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('recomp-lens', today);
  const state = useTrialResource(recompRowsSpec(today), gate);
  // `measuredOverview: null` is the server saying its history read failed: shown as a failure, not as no readings.
  const history = state.data?.measuredOverview ?? null;
  const windows = history ? recomp(history, today) : null;
  const none = !!windows && windows.every((window) => window.lines.every((line) => line.readings === 0));
  const shown = trialView({ gate, hasData: !!windows, loading: state.loading, empty: none });
  return (
    <PageLayout
      title="Body change lens"
      subtitle="Trial · 8 and 12 weeks"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Body change lens" busy={state.loading} error={state.data ? state.error : null} onRetry={state.refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={state.refreshing} onRefresh={gate === 'on' ? state.refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' || !windows ? (
            <StateCard
              error
              title="Couldn’t load your readings"
              message="Check your connection and try again."
              action="Retry"
              loading={state.refreshing}
              onAction={state.refresh}
            />
          ) : shown === 'empty' ? (
            <StateCard title="No readings yet" message={RECOMP_EMPTY} />
          ) : (
            <>
              {windows.map((window) => (
                <GroupCard
                  key={window.weeks}
                  title={window.title}
                  count={window.count}
                  lines={[...window.lines.map((line) => line.text), ...(window.note ? [window.note] : [])]}
                  label={window.spoken}
                />
              ))}
              <AppText variant="caption" tone="muted">
                {RECOMP_NOTE}
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
