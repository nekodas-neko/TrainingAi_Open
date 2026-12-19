import { useEffect, useRef, useState } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import { AppButton, AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { friendsSpec } from '../../social/data/models';
import { librarySpec, recordsSpec } from '../../workouts/data/models';
import { useWeightUnitsByName } from '../../workouts/logging/WorkoutJournalProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { TrialOff } from '../components/TrialOff';
import { acceptedFriends, friendLiftsSpec } from '../data/friend-compare';
import { programExerciseIdsSpec, type ProgramExerciseIds } from '../data/program-exercise-ids';
import {
  NO_FIGURES_LINE,
  NO_FRIENDS_LINE,
  NO_SESSION_LINE,
  plannedIdsFromRead,
  TONIGHT_NOTE,
  tonightLine,
  tonightRows,
  tonightSessionSpec,
  type FriendFigures,
} from '../data/tonight-lifts';
import { trialView, type TrialGate } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { useTrainingSync, useWorkoutResources } from '../../workouts/data/WorkoutDataProvider';
import { ReadFailedCard } from '../components/ReadFailedCard';

type Friend = ReturnType<typeof acceptedFriends>[number];
type Outcome = { lifts: FriendFigures['lifts'] } | 'failed';

/**
 * One friend's lifts read. It tells the screen when it has an answer (or has failed) so the next friend is read
 * after it, one at a time as Lift compare does; a failed read shows its own Retry and never an empty list, and
 * the others stay shown. The answer is held in memory only, and only until the screen is left.
 */
function FriendReader({ friend, gate, report }: { friend: Friend; gate: TrialGate; report: (id: string, outcome: Outcome | null) => void }) {
  const spec = friendLiftsSpec(friend.id);
  const lifts = useTrialResource(spec, gate);
  const resources = useWorkoutResources();
  // The answer is held in memory for this visit only. Leaving the screen (or switching the Trial off from the
  // hub) drops it, so the next visit reads every friend again, one at a time, and never paints the last
  // visit's figures first. Declared after the read so its reader is released before this runs, and
  // synchronous, so a reader mounted straight after is never blanked by a late reset (#4834).
  useEffect(() => () => resources?.dropUnread({ path: spec.path }), [resources, spec.path]);
  const failed = lifts.notFound || lifts.error !== null;
  const answer = failed ? null : (lifts.data?.lifts ?? null);
  useEffect(() => {
    report(friend.id, failed ? 'failed' : answer ? { lifts: answer } : null);
    // `report` is stable; the outcome is what changes.
  }, [failed, answer, friend.id, report]);
  if (!failed) return null;
  return (
    <Stack gap="xs" accessible={false}>
      <AppText tone="danger" accessibilityRole="alert">{`Couldn’t load ${friend.name}’s lifts. Check your connection and try again.`}</AppText>
      <AppButton title={`Retry ${friend.name}`} variant="surface" onPress={lifts.refresh} />
    </Stack>
  );
}

/**
 * The exercise ids of the program tonight's session belongs to (#4835), read through the Trial's own route so the
 * planned exercises are matched by their own id. It tells the screen when it has an answer or has failed (the names
 * are then the fallback); it paints nothing, and the ids are held in memory for this visit only.
 */
function IdsReader({
  programId,
  gate,
  report,
  refreshRef,
}: {
  programId: string;
  gate: TrialGate;
  report: (id: string, outcome: ProgramExerciseIds | 'failed' | null) => void;
  refreshRef: { current: (() => void) | null };
}) {
  const read = useTrialResource(programExerciseIdsSpec(programId), gate);
  // Pull to refresh reads the ids again too (#4846): after a failed read the Trial would otherwise stay on names.
  const { refresh } = read;
  useEffect(() => {
    refreshRef.current = refresh;
    return () => {
      if (refreshRef.current === refresh) refreshRef.current = null;
    };
  }, [refresh, refreshRef]);
  const failed = read.notFound || read.error !== null;
  const answer = failed ? 'failed' : (read.data ?? null);
  useEffect(() => {
    report(programId, answer);
  }, [programId, answer, report]);
  useEffect(() => () => report(programId, null), [programId, report]);
  return null;
}

/**
 * Trial: for the next planned session, your best estimated one-rep max and each accepted friend's on the same
 * exercise, matched on the library id only. Read only; nothing is sent. Switching off or changing account
 * leaves nothing of a friend's: the figures are held in this screen's memory.
 */
export function FriendsTonightLiftsTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('friends-tonight-lifts', today);
  const session = useTrialResource(tonightSessionSpec, gate);
  const records = useTrialResource(recordsSpec, gate);
  const library = useTrialResource(librarySpec, gate);
  const friends = useTrialResource(friendsSpec, gate);
  const unitOfLift = useWeightUnitsByName();
  const [outcomes, setOutcomes] = useState<Record<string, Outcome | null>>({});
  const [report] = useState(() => (id: string, outcome: Outcome | null) =>
    setOutcomes((held) => {
      const before = held[id] ?? null;
      const same = before === outcome || (!!before && !!outcome && before !== 'failed' && outcome !== 'failed' && before.lifts === outcome.lifts);
      return same ? held : { ...held, [id]: outcome };
    }),
  );
  const sync = useTrainingSync();
  // The route knows server ids only; a program made on the phone and not yet synced may carry a local id (#4846).
  const rawProgramId = session.data?.session?.programId;
  const programId = rawProgramId ? (sync.store?.resolveProgramId(rawProgramId) ?? rawProgramId) : undefined;
  const [idsRead, setIdsRead] = useState<{ programId: string; outcome: ProgramExerciseIds | 'failed' } | null>(null);
  const [reportIds] = useState(() => (id: string, outcome: ProgramExerciseIds | 'failed' | null) => setIdsRead((held) => (outcome === null ? (held?.programId === id ? null : held) : held?.programId === id && held.outcome === outcome ? held : { programId: id, outcome })));
  const idsOutcome = programId && idsRead?.programId === programId ? idsRead.outcome : null;
  const accepted = acceptedFriends(friends.data?.friendships);
  const planned = session.data?.session?.exercises?.map((exercise) => exercise.exerciseName) ?? [];
  const failedOwn = session.error !== null || records.error !== null || library.error !== null || friends.error !== null;
  const haveOwn = !!session.data && !!records.data && !!library.data && !!friends.data;
  const shown = trialView({
    gate,
    hasData: haveOwn,
    // Rows wait for the program's ids when the session names its program, so a row is never painted from a name and
    // then moved by an id. A failed ids read ends the wait and the names are used.
    loading: (!haveOwn && !failedOwn) || (haveOwn && gate === 'on' && !!programId && idsOutcome === null),
    empty: haveOwn && planned.length === 0,
  });
  // Friends are read in order: the next is mounted once the one before has an answer or has failed.
  const firstOpen = accepted.findIndex((friend) => !outcomes[friend.id]);
  const mounted = firstOpen === -1 ? accepted : accepted.slice(0, firstOpen + 1);
  const figures: FriendFigures[] = accepted.flatMap((friend) => {
    const outcome = outcomes[friend.id];
    return outcome && outcome !== 'failed' ? [{ friendId: friend.id, name: friend.name, lifts: outcome.lifts }] : [];
  });
  const ids = idsOutcome && idsOutcome !== 'failed' ? plannedIdsFromRead(session.data?.session, idsOutcome) : null;
  const rows = haveOwn ? tonightRows(planned, library.data!.exercises, records.data!.records, figures, ids) : [];
  const idsRefresh = useRef<(() => void) | null>(null);
  const refresh = () => {
    session.refresh();
    idsRefresh.current?.();
    records.refresh();
    library.refresh();
    friends.refresh();
  };
  return (
    <PageLayout
      title="Friends’ numbers for tonight’s lifts"
      subtitle="Trial · friends"
      onBack={onBack}
      actions={gate === 'on' ? <StatusIndicator label="Friends’ numbers for tonight’s lifts" busy={session.loading} error={haveOwn ? session.error : null} onRetry={refresh} /> : undefined}
    >
      <TabPanel refreshing={session.refreshing} onRefresh={gate === 'on' ? refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {gate === 'on' && programId ? <IdsReader key={programId} programId={programId} gate={gate} report={reportIds} refreshRef={idsRefresh} /> : null}
          {shown === 'off' ? (
            <TrialOff />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' ? (
            <ReadFailedCard
              title="Couldn’t load tonight’s session"
              loading={session.refreshing}
              onRetry={refresh}
            />
          ) : shown === 'empty' ? (
            <StateCard title="Nothing planned" message={NO_SESSION_LINE} />
          ) : (
            <>
              {mounted.map((friend) => (
                <FriendReader key={friend.id} friend={friend} gate={gate} report={report} />
              ))}
              {accepted.length === 0 ? <AppText tone="muted">{NO_FRIENDS_LINE}</AppText> : null}
              {rows.length === 0 ? (
                <StateCard title="No figures yet" message={NO_FIGURES_LINE} />
              ) : (
                <Card padded={false}>
                  {rows.map((row, index) => {
                    const line = tonightLine(row, unitOfLift(row.exercise));
                    return (
                      <Stack
                        key={row.exercise}
                        accessible
                        accessibilityLabel={line}
                        style={{
                          padding: theme.spacing.md,
                          minHeight: theme.sizes.touchTarget,
                          borderBottomWidth: index === rows.length - 1 ? 0 : 1,
                          borderBottomColor: theme.colors.border,
                        }}
                      >
                        <AppText style={{ fontVariant: ['tabular-nums'] }}>{line}</AppText>
                      </Stack>
                    );
                  })}
                </Card>
              )}
              <AppText variant="caption" tone="muted">{TONIGHT_NOTE}</AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
