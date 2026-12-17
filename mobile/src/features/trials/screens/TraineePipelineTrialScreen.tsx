import { useEffect, useRef, useState, type ReactNode } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { askableTrainees, sentProgramsSpec } from '../data/programs-sent';
import { NO_PIPELINE_LINE, PIPELINE_NOTE, pipelineRow, programsUnreadableLine, trainerRows, waitingRequests } from '../data/trainee-pipeline';
import { relationshipsSpec, type TrainerRelationshipRow } from '../data/trainer-models';
import { trialView, type TrialGate } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { useDropUnreadOnLeave } from '../data/useDropUnread';
import { InlineRetry } from '../components/InlineRetry';
import { TrialOff } from '../components/TrialOff';

/** What one row looks like: the name, what stage it has reached, and one TalkBack stop for both. */
function RowFrame({ last, children }: { last: boolean; children: ReactNode }) {
  const { theme } = useTheme();
  return (
    <Stack
      gap="xs"
      style={{
        padding: theme.spacing.md,
        minHeight: theme.sizes.touchTarget,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: theme.colors.border,
      }}
    >
      {children}
    </Stack>
  );
}

function RowText({ name, line, spoken }: { name: string; line: string; spoken: string }) {
  return (
    <Stack gap="xxs" accessible accessibilityLabel={spoken}>
      <AppText variant="label">{name}</AppText>
      <AppText style={{ fontVariant: ['tabular-nums'] }}>{line}</AppText>
    </Stack>
  );
}

/** A person whose programs are not asked for: a request not yet accepted, an ended one, or an id the programs read cannot use. */
function StaticRow({ row, timezone, today, last }: { row: TrainerRelationshipRow; timezone: string | undefined; today: string; last: boolean }) {
  const shown = pipelineRow(row, null, timezone, today);
  return (
    <RowFrame last={last}>
      <RowText name={shown.name} line={shown.line} spoken={shown.spoken} />
    </RowFrame>
  );
}

/**
 * An accepted trainee. Its own read of the programs sent to them, the one Programs I have sent makes, so one that
 * fails says so for that person alone and leaves the others shown.
 */
function AcceptedRow({
  row,
  gate,
  today,
  timezone,
  last,
  round,
}: {
  row: TrainerRelationshipRow;
  gate: TrialGate;
  today: string;
  timezone: string | undefined;
  last: boolean;
  /** Counts the refreshes asked of the whole page; each one re-reads this trainee's programs too. */
  round: number;
}) {
  const { theme } = useTheme();
  const spec = sentProgramsSpec(row.traineeId ?? '');
  const programs = useTrialResource(spec, gate);
  useDropUnreadOnLeave(spec);
  const refreshPrograms = useRef(programs.refresh);
  refreshPrograms.current = programs.refresh;
  useEffect(() => {
    if (round > 0) refreshPrograms.current();
  }, [round]);
  const failed = programs.error !== null || programs.notFound;
  const shown = pipelineRow(row, programs.data && !failed ? programs.data.programs : null, timezone, today);
  return (
    <RowFrame last={last}>
      <RowText name={shown.name} line={shown.line} spoken={shown.spoken} />
      {failed ? (
        <InlineRetry message={programsUnreadableLine(shown.name)} onRetry={programs.refresh} label={`Retry ${shown.name}`} />
      ) : !programs.data ? (
        <Skeleton style={{ height: theme.sizes.touchTarget }} />
      ) : null}
    </RowFrame>
  );
}

/**
 * Trial: for a trainer, one row per person with the furthest stage reached and how long ago; for a trainee, the requests
 * waiting on them. It reads the trainer routes only, asks, chases and sends nothing.
 */
export function TraineePipelineTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const zone = timezone ?? undefined;
  const gate = useTrialGate('trainee-pipeline', today);
  const relationships = useTrialResource(relationshipsSpec, gate);
  const userId = relationships.resources?.connection.userId ?? null;
  const people = trainerRows(relationships.data?.asTrainer, userId);
  const waiting = waitingRequests(relationships.data?.asTrainee, userId, zone, today);
  const askable = new Set(askableTrainees(people.filter((row) => row.status === 'accepted')).map((row) => row.id));
  const [round, setRound] = useState(0);
  // Pull-to-refresh and Retry re-read the relationships list and every accepted trainee's programs behind it.
  const refreshAll = () => {
    relationships.refresh();
    setRound((now) => now + 1);
  };
  const shown = trialView({
    gate,
    hasData: !!relationships.data && !!userId,
    loading: relationships.loading || (!userId && !relationships.error),
    empty: people.length === 0 && waiting.length === 0,
  });
  return (
    <PageLayout
      title="Trainee pipeline"
      subtitle="Trial · trainer and trainee"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Trainee pipeline" busy={relationships.loading} error={relationships.data ? relationships.error : null} onRetry={refreshAll} />
        ) : undefined
      }
    >
      <TabPanel refreshing={relationships.refreshing} onRefresh={gate === 'on' ? refreshAll : undefined}>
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
              title="Couldn’t load your trainees and requests"
              message="Check your connection and try again."
              action="Retry"
              loading={relationships.refreshing}
              onAction={refreshAll}
            />
          ) : shown === 'empty' ? (
            <StateCard title="Nobody yet" message={NO_PIPELINE_LINE} />
          ) : (
            <>
              {people.length > 0 ? (
                <Stack gap="xs">
                  <AppText variant="eyebrow" tone="muted">
                    People you train
                  </AppText>
                  <Card padded={false}>
                    {people.map((row, index) =>
                      askable.has(row.id) ? (
                        <AcceptedRow key={row.id} row={row} gate={gate} today={today} timezone={zone} last={index === people.length - 1} round={round} />
                      ) : (
                        <StaticRow key={row.id} row={row} today={today} timezone={zone} last={index === people.length - 1} />
                      ),
                    )}
                  </Card>
                </Stack>
              ) : null}
              {waiting.length > 0 ? (
                <Stack gap="xs">
                  <AppText variant="eyebrow" tone="muted">
                    Waiting on you
                  </AppText>
                  <Card padded={false}>
                    {waiting.map((request, index) => (
                      <RowFrame key={request.key} last={index === waiting.length - 1}>
                        <Stack accessible accessibilityLabel={request.line}>
                          <AppText>{request.line}</AppText>
                        </Stack>
                      </RowFrame>
                    ))}
                  </Card>
                </Stack>
              ) : null}
              <AppText variant="caption" tone="muted">
                {PIPELINE_NOTE}
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
