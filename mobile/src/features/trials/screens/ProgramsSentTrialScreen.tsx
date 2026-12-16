import { todayInTz } from '@trainingai/shared/date-utils';
import { AppButton, AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { NO_TRAINEES_LINE, SENT_NOTE, askableTrainees, sentBlock, sentProgramsSpec } from '../data/programs-sent';
import { relationshipsSpec, type TrainerRelationshipRow } from '../data/trainer-models';
import { personName, peopleGroups } from '../data/trainer-view';
import { trialView, type TrialGate } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { TrialOff } from '../components/TrialOff';

/** One trainee's block. Its own read, so one that fails says so for that person alone and leaves the others shown. */
function TraineeBlock({
  row,
  gate,
  today,
  timezone,
  last,
}: {
  row: TrainerRelationshipRow;
  gate: TrialGate;
  today: string;
  timezone: string | undefined;
  last: boolean;
}) {
  const { theme } = useTheme();
  const programs = useTrialResource(sentProgramsSpec(row.traineeId ?? ''), gate);
  const name = personName(row.otherUser);
  const failed = programs.error !== null || programs.notFound;
  const block = programs.data && !failed ? sentBlock(row, programs.data.programs, timezone, today) : null;
  const frame = {
    padding: theme.spacing.md,
    minHeight: theme.sizes.touchTarget,
    borderBottomWidth: last ? 0 : 1,
    borderBottomColor: theme.colors.border,
  };
  if (!block) {
    return (
      <Stack gap="xs" style={frame}>
        <AppText variant="label">{name}</AppText>
        {failed ? (
          <>
            <AppText variant="caption" tone="danger" accessibilityRole="alert">
              {`Couldn’t load the programs sent to ${name}. Check your connection and try again.`}
            </AppText>
            <AppButton title={`Retry ${name}`} variant="surface" onPress={programs.refresh} />
          </>
        ) : (
          <Skeleton style={{ height: theme.sizes.touchTarget }} />
        )}
      </Stack>
    );
  }
  return (
    <Stack gap="xs" accessible accessibilityLabel={block.spoken} style={frame}>
      <AppText variant="label">{block.name}</AppText>
      <AppText variant="caption" tone="muted">
        {block.summary}
      </AppText>
      {block.lines.map((line, index) => (
        <AppText key={index} style={{ fontVariant: ['tabular-nums'] }}>
          {line}
        </AppText>
      ))}
    </Stack>
  );
}

/**
 * Trial: the programs you sent each trainee, when, whether each is on and how long since the last. It reads the
 * trainer routes only and nothing about how a trainee trains. Trainer side only.
 */
export function ProgramsSentTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('programs-sent', today);
  const relationships = useTrialResource(relationshipsSpec, gate);
  const userId = relationships.resources?.connection.userId ?? null;
  const trainees = askableTrainees(peopleGroups(relationships.data, userId).trainees);
  const shown = trialView({ gate, hasData: !!relationships.data && !!userId, loading: relationships.loading || (!userId && !relationships.error), empty: trainees.length === 0 });
  return (
    <PageLayout
      title="Programs I have sent"
      subtitle="Trial · trainer"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Programs I have sent" busy={relationships.loading} error={relationships.data ? relationships.error : null} onRetry={relationships.refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={relationships.refreshing} onRefresh={gate === 'on' ? relationships.refresh : undefined}>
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
              title="Couldn’t load your trainees"
              message="Check your connection and try again."
              action="Retry"
              loading={relationships.refreshing}
              onAction={relationships.refresh}
            />
          ) : shown === 'empty' ? (
            <StateCard title="No trainees" message={NO_TRAINEES_LINE} />
          ) : (
            <>
              <Card padded={false}>
                {trainees.map((row, index) => (
                  <TraineeBlock key={row.id} row={row} gate={gate} today={today} timezone={timezone ?? undefined} last={index === trainees.length - 1} />
                ))}
              </Card>
              <AppText variant="caption" tone="muted">
                {SENT_NOTE}
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
