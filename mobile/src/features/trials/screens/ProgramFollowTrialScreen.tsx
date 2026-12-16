import { todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useAccountContext } from '../../account/AccountProvider';
import { useTrainingSync } from '../../workouts/data/WorkoutDataProvider';
import { programSpec } from '../../workouts/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { FOLLOW_NOTE, followRows, programSessionsSpec } from '../data/programme-follow';
import { assignedToMeSpec } from '../data/trainer-models';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { TrialOff } from '../components/TrialOff';

/**
 * Trial: the programs a trainer sent you, when each arrived, whether it is on and, for an active one, the sessions
 * you finished against it each week since. Trainee side only: it reads your own received list, programs and
 * finished sessions, and shows nothing for a trainer.
 */
export function ProgramFollowTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const userId = useAccountContext().dataReader?.userId ?? null;
  const sync = useTrainingSync();
  const gate = useTrialGate('program-follow', today);
  const received = useTrialResource(assignedToMeSpec, gate);
  const programs = useTrialResource(programSpec, gate);
  const finished = useTrialResource(programSessionsSpec, gate);
  const rows = received.data
    ? followRows(received.data.assignments, programs.data?.programs, userId, timezone ?? undefined, today, sync.store?.resolveProgramId.bind(sync.store), finished.data?.sessions)
    : [];
  const shown = trialView({ gate, hasData: !!received.data, loading: received.loading, empty: rows.length === 0 });
  const refresh = () => {
    received.refresh();
    programs.refresh();
    finished.refresh();
  };
  return (
    <PageLayout
      title="Program follow-through"
      subtitle="Trial · trainer"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Programs from your trainer" busy={received.loading} error={received.data ? received.error : null} onRetry={refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={received.refreshing} onRefresh={gate === 'on' ? refresh : undefined}>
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
              loading={received.refreshing}
              onAction={refresh}
            />
          ) : shown === 'empty' ? (
            <StateCard title="Nothing sent yet" message="When a trainer sends you a program, it shows here with when it arrived." />
          ) : (
            <>
              <Card padded={false}>
                {rows.map((row, index) => (
                  <Stack
                    key={row.key}
                    gap="xs"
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
                    <AppText variant="caption" tone="muted">
                      {row.line}
                    </AppText>
                    {row.summary ? <AppText variant="label">{row.summary}</AppText> : null}
                    {row.weeks.map((week) => (
                      <AppText key={week.weekStart} variant="caption" tone="muted">
                        {week.text}
                      </AppText>
                    ))}
                  </Stack>
                ))}
              </Card>
              <AppText variant="caption" tone="muted">
                {FOLLOW_NOTE}
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
