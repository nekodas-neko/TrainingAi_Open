import { todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useAccountContext } from '../../account/AccountProvider';
import { useTrainingSync } from '../../workouts/data/WorkoutDataProvider';
import { programSpec } from '../../workouts/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { GroupCard } from '../components/GroupCard';
import { InlineRetry } from '../components/InlineRetry';
import { TrialOff } from '../components/TrialOff';
import { assignedToMeSpec } from '../data/trainer-models';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { NEWS_NOTE, newsRows } from '../data/whats-new';

/**
 * Trial: for each program a trainer sent you, set beside your active program: its sessions a week against yours, and
 * which of its exercises you already do and which are new, matched by exercise id and never by name. Trainee side
 * only: it reads your own received list and programs, and nothing goes back to the trainer.
 */
export function WhatsNewTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const userId = useAccountContext().dataReader?.userId ?? null;
  const sync = useTrainingSync();
  const gate = useTrialGate('whats-new', today);
  const received = useTrialResource(assignedToMeSpec, gate);
  const programs = useTrialResource(programSpec, gate);
  const ready = !!received.data && !!programs.data;
  const rows = ready ? newsRows(received.data!.assignments, programs.data!.programs, userId, sync.store?.resolveProgramId.bind(sync.store)) : [];
  const busy = received.loading || programs.loading;
  const shown = trialView({ gate, hasData: ready, loading: busy && !ready, empty: ready && rows.length === 0 });
  const refresh = () => {
    received.refresh();
    programs.refresh();
  };
  return (
    <PageLayout
      title="What’s new in the program I was sent"
      subtitle="Trial · trainer"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Programs from your trainer" busy={busy} error={ready ? (received.error ?? programs.error) : null} onRetry={refresh} />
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
            <StateCard title="Nothing sent yet" message="When a trainer sends you a program, what is new in it shows here." />
          ) : (
            <>
              {rows.map((row) => (
                <Stack key={row.key} gap="sm">
                  <GroupCard title={row.title} count={row.onPhone ? 'Program from your trainer' : 'Not on this phone yet'} lines={row.lines} label={row.spoken} />
                  {row.onPhone ? null : <InlineRetry message="It may still be arriving, or it may have been deleted." onRetry={refresh} />}
                </Stack>
              ))}
              <AppText variant="caption" tone="muted">{NEWS_NOTE}</AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
