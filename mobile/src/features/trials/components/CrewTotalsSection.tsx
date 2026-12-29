import { useEffect, useRef, useState } from 'react';
import { AppText, Card, Skeleton, Stack, StateCard } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { friendsSpec } from '../../social/data/models';
import { librarySpec, recordsSpec } from '../../workouts/data/models';
import { useWeightUnitsByName } from '../../workouts/logging/WorkoutJournalProvider';
import { InlineRetry } from './InlineRetry';
import { CREW_NOTE, NO_CREW_LINE, NO_SHARED_LIFT_LINE, crewCounts, crewIntro, crewLine, crewRows } from '../data/crew-totals';
import { CREW_FRIEND_LIFTS_OPTIONS } from '../data/crew-friend-lifts-options';
import { acceptedFriends, friendLiftsSpec } from '../data/friend-compare';
import { useTrialResource } from '../data/useTrialResource';
import { ReadFailedCard } from './ReadFailedCard';

import { useRefreshOn } from './useRefreshOn';

type Friend = ReturnType<typeof acceptedFriends>[number];
type Lifts = { exerciseId?: string | null; estimated1rm: number }[];
type Outcome = { lifts: Lifts } | 'failed';
/** One array for "nothing to show", so a re-render reports the same answer and does not loop. */
const NOTHING: Lifts = [];

/**
 * One friend's lifts read. It tells the screen when it has an answer (or has failed) so the next friend is read after
 * it, one at a time; a failed read shows its own named Retry and never reads as "shares nothing". The answer is held
 * in memory only: the shared hook drops it when the screen is left, so the next visit reads afresh. A friend who has
 * been removed answers "not found" and counts as having nothing to show.
 */
function FriendReader({ friend, report, again }: { friend: Friend; report: (id: string, outcome: Outcome | null) => void; again: number }) {
  const lifts = useTrialResource(friendLiftsSpec(friend.id), 'on', CREW_FRIEND_LIFTS_OPTIONS);
  const failed = !lifts.notFound && lifts.error !== null;
  const answer = lifts.notFound ? NOTHING : failed ? null : (lifts.data?.lifts ?? null);
  useEffect(() => {
    report(friend.id, failed ? 'failed' : answer ? { lifts: answer } : null);
  }, [failed, answer, friend.id, report]);
  // The screen's refresh and Retry bump `again`; each friend's lifts are read again (not on mount, which already read them).
  const seen = useRef(again);
  const readAgain = lifts.refresh;
  useEffect(() => {
    if (seen.current === again) return;
    seen.current = again;
    readAgain();
  }, [again, readAgain]);
  if (!failed) return null;
  return <InlineRetry failure={lifts.error} message={`Couldn’t load ${friend.name}’s lifts.`} onRetry={lifts.refresh} what={`${friend.name}’s lifts`} />;
}

/**
 * For each weighted lift, the total of everyone's best estimated one-rep max, over you and the accepted friends
 * who share lifts, beside your own. Read only; nothing is sent or saved. The friends' figures are only held in
 * memory: closing the section, leaving or switching off drops them.
 */
export function CrewTotalsSection({ refreshToken }: { refreshToken: number }) {
  const { theme } = useTheme();
  const records = useTrialResource(recordsSpec, 'on');
  const library = useTrialResource(librarySpec, 'on');
  const friends = useTrialResource(friendsSpec, 'on');
  const unitOfLift = useWeightUnitsByName();
  const [outcomes, setOutcomes] = useState<Record<string, Outcome | null>>({});
  const [report] = useState(() => (id: string, outcome: Outcome | null) =>
    setOutcomes((held) => {
      const before = held[id] ?? null;
      // A friend who has answered or failed stays so while read again, so a refresh keeps the finished rows.
      if (outcome === null && before !== null) return held;
      const same = before === outcome || (!!before && !!outcome && before !== 'failed' && outcome !== 'failed' && before.lifts === outcome.lifts);
      return same ? held : { ...held, [id]: outcome };
    }),
  );
  const accepted = acceptedFriends(friends.data?.friendships);
  const failedOwn = records.error !== null || library.error !== null || friends.error !== null;
  const haveOwn = !!records.data && !!library.data && !!friends.data;
  // Friends are read in order: the next is mounted once the one before has an answer or has failed.
  const firstOpen = accepted.findIndex((friend) => !outcomes[friend.id]);
  const mounted = firstOpen === -1 ? accepted : accepted.slice(0, firstOpen + 1);
  const answers = accepted.map((friend) => outcomes[friend.id] ?? null);
  const counts = crewCounts(answers);
  const crew = answers.flatMap((answer) => (answer && answer !== 'failed' ? [answer] : []));
  const rows = haveOwn ? crewRows(library.data!.exercises, records.data!.records, crew) : [];
  const waiting = answers.some((answer) => answer === null);
  const [again, setAgain] = useState(0);
  const refresh = () => {
    setAgain((n) => n + 1);
    records.refresh();
    library.refresh();
    friends.refresh();
  };
  useRefreshOn(refreshToken, refresh);
  if (!haveOwn) {
    return failedOwn ? (
      <ReadFailedCard failure={[records.error, library.error, friends.error]} title="Couldn’t load your lifts and friends" loading={records.refreshing} onRetry={refresh} />
    ) : (
      <Card>
        <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
      </Card>
    );
  }
  return (
    <Stack gap="md">
      {records.error ? <InlineRetry failure={records.error} message="Couldn’t update. This is the last copy." onRetry={refresh} what="crew totals" /> : null}
              {mounted.map((friend) => (
                <FriendReader key={friend.id} friend={friend} report={report} again={again} />
              ))}
              {accepted.length === 0 ? (
                <StateCard title="No crew yet" message={NO_CREW_LINE} />
              ) : (
                <>
                  <AppText accessibilityLabel={crewIntro(counts.sharing, counts.none)}>{waiting ? 'Reading your friends’ lifts…' : crewIntro(counts.sharing, counts.none)}</AppText>
                  {waiting ? null : rows.length === 0 ? (
                    <StateCard title="No totals yet" message={NO_SHARED_LIFT_LINE} />
                  ) : (
                    <Card padded={false}>
                      {rows.map((row, index) => {
                        const line = crewLine(row, unitOfLift(row.exercise));
                        return (
                          <Stack
                            key={row.id}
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
                </>
              )}
      <AppText variant="caption" tone="muted">{CREW_NOTE}</AppText>
    </Stack>
  );
}
