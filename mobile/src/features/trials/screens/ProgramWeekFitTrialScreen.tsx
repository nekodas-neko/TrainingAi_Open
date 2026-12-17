import { todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useAccountContext } from '../../account/AccountProvider';
import { useTrainingSync } from '../../workouts/data/WorkoutDataProvider';
import { programSpec } from '../../workouts/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { InlineRetry } from '../components/InlineRetry';
import { TrialOff } from '../components/TrialOff';
import { WeekFitStrip } from '../components/WeekFitStrip';
import { liftingReadSpec } from '../data/shared-reads';
import { assignedToMeSpec } from '../data/trainer-models';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { FIT_NOTE, fitRows, trainedWeekdays } from '../data/week-fit';

/**
 * Trial: for each program a trainer sent you, the weekdays it schedules beside the weekdays you trained on in the last
 * 4 whole weeks. Trainee side only: it reads your own received list, programs and finished sessions, gives no verdict
 * and sends nothing to the trainer.
 */
export function ProgramWeekFitTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const userId = useAccountContext().dataReader?.userId ?? null;
  const sync = useTrainingSync();
  const gate = useTrialGate('program-week-fit', today);
  const received = useTrialResource(assignedToMeSpec, gate);
  const programs = useTrialResource(programSpec, gate);
  const lifts = useTrialResource(liftingReadSpec, gate);
  const ready = !!received.data && !!programs.data;
  const trained = lifts.data ? trainedWeekdays(lifts.data.sessions, today) : null;
  const rows = ready ? fitRows(received.data!.assignments, programs.data!.programs, userId, trained, sync.store?.resolveProgramId.bind(sync.store)) : [];
  const busy = received.loading || programs.loading;
  const shown = trialView({ gate, hasData: ready, loading: busy && !ready, empty: ready && rows.length === 0 });
  const liftsFailed = !lifts.data && lifts.error !== null;
  const refresh = () => {
    received.refresh();
    programs.refresh();
    lifts.refresh();
  };
  return (
    <PageLayout
      title="Week fit of a program I was sent"
      subtitle="Trial · trainer"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Week fit of a program I was sent" busy={busy} error={ready ? (received.error ?? programs.error) : null} onRetry={refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={received.refreshing || programs.refreshing} onRefresh={gate === 'on' ? refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' ? (
            <StateCard
              error
              title="Couldn’t load your programs"
              message="Check your connection and try again."
              action="Retry"
              loading={received.refreshing || programs.refreshing}
              onAction={refresh}
            />
          ) : shown === 'empty' ? (
            <StateCard title="Nothing sent yet" message="When a trainer sends you a program, its weekdays are set beside yours here." />
          ) : (
            <>
              {liftsFailed ? <InlineRetry message="Your finished workouts could not be read, so no counts are shown. Check your connection and try again." onRetry={lifts.refresh} what="your workouts" /> : null}
              <Card padded={false}>
                {rows.map((row, index) => (
                  <Stack
                    key={row.key}
                    gap="sm"
                    accessible
                    accessibilityLabel={row.spoken}
                    style={{
                      padding: theme.spacing.md,
                      minHeight: theme.sizes.touchTarget,
                      borderBottomWidth: index === rows.length - 1 ? 0 : 1,
                      borderBottomColor: theme.colors.border,
                    }}
                  >
                    <AppText variant="label">{row.title}</AppText>
                    {row.onPhone ? <WeekFitStrip cells={row.cells} counted={row.trainedLine !== null} /> : null}
                    <AppText variant="caption" tone="muted">
                      {row.programLine}
                    </AppText>
                    {row.onPhone ? (
                      <AppText variant="caption" tone="muted">
                        {row.trainedLine ?? (liftsFailed ? 'You trained: not read.' : 'You trained: reading your workouts…')}
                      </AppText>
                    ) : null}
                  </Stack>
                ))}
              </Card>
              <AppText variant="caption" tone="muted">
                {FIT_NOTE}
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
