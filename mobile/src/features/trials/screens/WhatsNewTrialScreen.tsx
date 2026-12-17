import { useEffect, useRef, useState } from 'react';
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
import { programExerciseIdsSpec, type ProgramExerciseIds } from '../data/program-exercise-ids';
import { NEWS_NOTE, idReadTargets, newsRows, type IdsByProgram } from '../data/whats-new';
import type { TrialGate } from '../data/trial-state';

/** An answer, a failed read, or nothing yet (still reading, or no longer read). */
type IdsOutcome = ProgramExerciseIds | 'failed' | null;
type IdsReport = (id: string, outcome: IdsOutcome, refresh: (() => void) | null) => void;

/**
 * One program's exercise ids (#4835), read through the Trial's own route. It reports the answer (or none, for a
 * failed read) up to the screen and hands over its refresh, so one Retry can read again every program that
 * failed. It paints nothing; the ids are held in memory for this visit only.
 */
function IdsReader({ programId, gate, report }: { programId: string; gate: TrialGate; report: IdsReport }) {
  const read = useTrialResource(programExerciseIdsSpec(programId), gate);
  const failed = read.notFound || read.error !== null;
  const outcome: IdsOutcome = failed ? 'failed' : (read.data ?? null);
  const { refresh } = read;
  useEffect(() => {
    report(programId, outcome, refresh);
  }, [programId, outcome, refresh, report]);
  // When this program is no longer read (the lists changed, or the screen is left) its answer and refresh go too.
  useEffect(() => () => report(programId, null, null), [programId, report]);
  return null;
}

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
  const resolve = sync.store?.resolveProgramId.bind(sync.store);
  const targets = ready && gate === 'on' ? idReadTargets(received.data!.assignments, programs.data!.programs, userId, resolve) : [];
  const [outcomes, setOutcomes] = useState<Record<string, ProgramExerciseIds | 'failed'>>({});
  const refreshers = useRef(new Map<string, () => void>());
  const [report] = useState<IdsReport>(() => (id: string, outcome: IdsOutcome, refresh: (() => void) | null) => {
    if (refresh) refreshers.current.set(id, refresh);
    else refreshers.current.delete(id);
    setOutcomes((held) => {
      if (outcome === null) {
        if (!(id in held)) return held;
        const { [id]: _gone, ...rest } = held;
        return rest;
      }
      return held[id] === outcome ? held : { ...held, [id]: outcome };
    });
  });
  // A program still being read is not a failed read: its line says so and offers no Retry until the read ends.
  const ids: IdsByProgram = Object.fromEntries(Object.entries(outcomes).map(([id, outcome]) => [id, outcome === 'failed' ? undefined : outcome]));
  const reading = new Set(targets.filter((id) => !(id in outcomes)));
  const rows = ready ? newsRows(received.data!.assignments, programs.data!.programs, userId, resolve, ids, reading) : [];
  const busy = received.loading || programs.loading;
  const shown = trialView({ gate, hasData: ready, loading: busy && !ready, empty: ready && rows.length === 0 });
  const refresh = () => {
    received.refresh();
    programs.refresh();
    for (const again of refreshers.current.values()) again();
  };
  return (
    <PageLayout
      title="What’s new in the program I was sent"
      subtitle="Trial · trainer"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="What’s new in the program I was sent" busy={busy} error={ready ? (received.error ?? programs.error) : null} onRetry={refresh} />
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
              {targets.map((id) => (
                <IdsReader key={id} programId={id} gate={gate} report={report} />
              ))}
              {rows.map((row) => (
                <Stack key={row.key} gap="sm">
                  <GroupCard title={row.title} count={row.onPhone ? 'Program from your trainer' : 'Not on this phone yet'} lines={row.lines} label={row.spoken} />
                  {!row.onPhone ? <InlineRetry message="It may still be arriving, or it may have been deleted." what={`${row.title}, program`} onRetry={refresh} /> : null}
                  {row.onPhone && row.matchMissing ? <InlineRetry message="Which exercises you already do could not be read. Check your connection and try again." what={`${row.title}, which exercises you already do`} onRetry={refresh} /> : null}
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
