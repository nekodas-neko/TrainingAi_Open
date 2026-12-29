import { useEffect, useState } from 'react';
import { formatDateDisplay } from '@trainingai/shared/date-utils';
import { AppText, Card, Skeleton, Stack } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { librarySpec, recordsSpec } from '../../workouts/data/models';
import { useTrainingSync, useWorkoutResources } from '../../workouts/data/WorkoutDataProvider';
import { oneRmTextIn } from '../../workouts/logging/preferences';
import { useWeightUnitsByName } from '../../workouts/logging/WorkoutJournalProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { friendLiftsSpec } from '../data/friend-compare';
import { compareLifts, type CompareLift } from '../data/compare-lifts';
import { programExerciseIdsSpec, type ProgramExerciseIds } from '../data/program-exercise-ids';
import { E1RM_GLOSS } from '../data/terms';
import { plannedIdsFromRead, tonightRows, tonightSessionSpec, NO_SESSION_LINE } from '../data/tonight-lifts';
import { spokenCard } from '../data/spoken';
import { useTrialResource } from '../data/useTrialResource';
import { InlineRetry } from './InlineRetry';
import { useRefreshOn } from './useRefreshOn';

export const NEXT_FAILED = 'Couldn’t load your next session, so no lift is marked.';
export const NO_SHARED_LIFTS = 'You do not log any of the same exercises yet.';

/**
 * The exercise ids of the program the next session belongs to (#4835), so planned exercises are matched by their
 * own id. It reports the answer or the failure (the names are then the fallback) and paints nothing.
 */
function IdsReader({ programId, refreshToken, report }: { programId: string; refreshToken: number; report: (id: string, outcome: ProgramExerciseIds | 'failed' | null) => void }) {
  const read = useTrialResource(programExerciseIdsSpec(programId), 'on');
  useRefreshOn(refreshToken, read.refresh);
  const answer = read.notFound || read.error !== null ? 'failed' : (read.data ?? null);
  useEffect(() => {
    report(programId, answer);
  }, [programId, answer, report]);
  return null;
}

/**
 * Your best estimated one-rep max beside one friend's: the exercises on your next session first and marked, then
 * every other exercise you both log. The friend's lifts are held in memory only and go when the screen is left.
 */
export function CompareLiftsTab({ friendId, friendName, refreshToken }: { friendId: string; friendName: string; refreshToken: number }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const unitOfLift = useWeightUnitsByName();
  const records = useTrialResource(recordsSpec, 'on');
  const theirs = useTrialResource(friendLiftsSpec(friendId), 'on', { dropOnLeave: true });
  const session = useTrialResource(tonightSessionSpec, 'on');
  const library = useTrialResource(librarySpec, 'on');
  const sync = useTrainingSync();
  const resources = useWorkoutResources();
  // The route knows server ids only; a program made on the phone and not yet synced may carry a local id (#4846).
  const rawProgramId = session.data?.session?.programId;
  const programId = rawProgramId ? (sync.store?.resolveProgramId(rawProgramId) ?? rawProgramId) : undefined;
  const [idsRead, setIdsRead] = useState<{ programId: string; outcome: ProgramExerciseIds | 'failed' } | null>(null);
  const [reportIds] = useState(() => (id: string, outcome: ProgramExerciseIds | 'failed' | null) => {
    if (outcome === null) return;
    setIdsRead((held) => (held?.programId === id && held.outcome === outcome ? held : { programId: id, outcome }));
  });
  // The ids are held for this visit only.
  useEffect(
    () => () => {
      if (programId) resources?.dropUnread(programExerciseIdsSpec(programId));
    },
    [resources, programId],
  );
  const refresh = () => {
    records.refresh();
    theirs.refresh();
    session.refresh();
    library.refresh();
  };
  useRefreshOn(refreshToken, refresh);
  const idsOutcome = programId && idsRead?.programId === programId ? idsRead.outcome : null;
  const reader = programId ? <IdsReader key={programId} programId={programId} refreshToken={refreshToken} report={reportIds} /> : null;
  if (theirs.notFound) return <AppText tone="muted">{friendName} isn’t sharing lifts with you.</AppText>;
  const mineFailed = !records.data && records.error !== null;
  const theirsFailed = !theirs.data && theirs.error !== null;
  if (mineFailed || theirsFailed) {
    return (
      <Card>
        <InlineRetry failure={[records.error, theirs.error]}
          message={theirsFailed ? `Couldn’t load ${friendName}’s lifts.` : 'Couldn’t load your records.'}
          onRetry={refresh}
          what="the lifts"
        />
      </Card>
    );
  }
  const nextFailed = (!session.data && session.error !== null) || (!library.data && library.error !== null);
  const nextReady = !!session.data && !!library.data && (!programId || idsOutcome !== null);
  // Waits for the next session too, so a row is never painted in one place and then moved up.
  if (!records.data || !theirs.data || (!nextReady && !nextFailed)) {
    return (
      <>
        {reader}
        <Card>
          <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
        </Card>
      </>
    );
  }
  const planned = nextFailed ? [] : (session.data!.session?.exercises?.map((exercise) => exercise.exerciseName) ?? []);
  const ids = idsOutcome && idsOutcome !== 'failed' ? plannedIdsFromRead(session.data?.session, idsOutcome) : null;
  const marked = planned.length
    ? tonightRows(planned, library.data!.exercises, records.data.records, [{ friendId, name: friendName, lifts: theirs.data.lifts }], ids)
    : [];
  const rows = compareLifts(marked, records.data.records, theirs.data.lifts, timezone, library.data?.exercises ?? []);
  const figure = (lift: CompareLift, kg: number | null, day: string) => {
    if (kg === null) return 'no record';
    const text = oneRmTextIn(kg, lift.exerciseType ?? 'weighted', unitOfLift(lift.exercise)) ?? '';
    return day ? `${text} · ${formatDateDisplay(day, 'short')}` : text;
  };
  return (
    <>
      {reader}
      {nextFailed ? (
        <InlineRetry failure={[session.error, library.error]} message={NEXT_FAILED} onRetry={refresh} what="your next session" />
      ) : planned.length === 0 ? (
        <AppText variant="caption" tone="muted">{NO_SESSION_LINE}</AppText>
      ) : null}
      {rows.length === 0 ? (
        <AppText tone="muted">{NO_SHARED_LIFTS}</AppText>
      ) : (
        <Card>
          <Stack gap="md">
            {rows.map((lift) => {
              const you = `You: ${figure(lift, lift.mineKg, lift.mineDay)}`;
              const them = `${friendName}: ${figure(lift, lift.theirKg, lift.theirDay)}`;
              return (
                <Stack key={lift.key} gap="xs" accessible accessibilityLabel={spokenCard(lift.exercise, lift.next && 'On your next session', you, them)}>
                  <AppText variant="label">{lift.exercise}</AppText>
                  {lift.next ? <AppText variant="finePrint" tone="brand">On your next session</AppText> : null}
                  <AppText variant="caption" style={{ fontVariant: ['tabular-nums'] }}>{you}</AppText>
                  <AppText variant="caption" style={{ fontVariant: ['tabular-nums'] }}>{them}</AppText>
                </Stack>
              );
            })}
          </Stack>
        </Card>
      )}
      <AppText variant="caption" tone="muted">{E1RM_GLOSS}</AppText>
    </>
  );
}
