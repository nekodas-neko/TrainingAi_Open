import { useEffect, useMemo, useState } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { AppText, Card, ListRow, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { friendMealLibraries } from '../../social/data/FriendMealLibraries';
import { friendsSpec } from '../../social/data/models';
import { useFriendMeals } from '../../social/data/useFriendMeals';
import { useWorkoutResources } from '../../workouts/data/WorkoutDataProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { InlineRetry } from '../components/InlineRetry';
import { TrialOff } from '../components/TrialOff';
import { useTrialLinks } from '../components/TrialLinks';
import {
  MEALS_NOTE,
  NO_MEALS_LINE,
  NO_MEALS_TITLE,
  mealFriends,
  mealRows,
  type FriendOutcome,
  type MealFriend,
} from '../data/friends-meals-protein';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { ReadFailedCard } from '../components/ReadFailedCard';

/**
 * One friend's shared meals, read through the friend meal screen's own reader. It tells the screen when it has an
 * answer (their meals, sharing off, or a failed read) so the next friend is read after it. A failed read shows its
 * own Retry and the others stay shown. The answer is held in memory for this visit only: when the screen is left, or
 * hidden under the friend meal screen, the friend's list and this answer are dropped, so the next visit reads again.
 */
function MealsReader({ friend, report }: { friend: MealFriend; report: (userId: string, outcome: FriendOutcome | null) => void }) {
  const library = useFriendMeals(friend.friendshipId);
  const resources = useWorkoutResources();
  const { meals, unavailable, error } = library;
  const outcome = useMemo<FriendOutcome | null>(
    () => (meals ? { kind: 'meals', meals } : unavailable ? { kind: 'off' } : error ? { kind: 'failed' } : null),
    [meals, unavailable, error],
  );
  useEffect(() => {
    report(friend.userId, outcome);
    // `report` is stable; the outcome is what changes.
  }, [outcome, friend.userId, report]);
  useEffect(
    () => () => {
      report(friend.userId, null);
      if (resources) friendMealLibraries(resources).forget(friend.friendshipId);
    },
    [resources, friend.userId, friend.friendshipId, report],
  );
  if (outcome?.kind !== 'failed') return null;
  return <InlineRetry message={`Couldn’t load ${friend.name}’s meals. Check your connection and try again.`} onRetry={library.refresh} what={`${friend.name}’s meals`} />;
}

/**
 * Trial: the saved meals friends chose to share, in one list by grams of protein for each 100 kcal, then by name.
 * Read only: it sorts, gives no advice and no target, and sends nothing. A tap opens that friend's own meal screen,
 * where a meal can be copied. A friend with sharing off is left out, and no friend's id is shown.
 */
export function FriendsMealsProteinTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('friends-meals-protein', today);
  const friends = useTrialResource(friendsSpec, gate);
  const links = useTrialLinks();
  const [outcomes, setOutcomes] = useState<Record<string, FriendOutcome | undefined>>({});
  const [report] = useState(() => (userId: string, outcome: FriendOutcome | null) =>
    setOutcomes((held) => {
      const before = held[userId] ?? null;
      const same = before === outcome || (!!before && !!outcome && before.kind === outcome.kind && (before.kind !== 'meals' || before.meals === (outcome as typeof before).meals));
      if (same) return held;
      const { [userId]: _gone, ...rest } = held;
      return outcome ? { ...rest, [userId]: outcome } : rest;
    }),
  );
  const people = mealFriends(friends.data?.friendships);
  const shown = trialView({ gate, hasData: !!friends.data, loading: friends.loading, empty: !!friends.data && people.length === 0 });
  // Friends are read in order: the next is mounted once the one before has an answer or has failed.
  const firstOpen = people.findIndex((friend) => !outcomes[friend.userId]);
  const mounted = gate === 'on' ? (firstOpen === -1 ? people : people.slice(0, firstOpen + 1)) : [];
  const reading = firstOpen !== -1;
  const rows = mealRows(people, outcomes);
  const sharers = new Set(rows.map((row) => row.userId)).size;
  const refresh = () => friends.refresh();
  return (
    <PageLayout
      title="Friends’ meals by protein"
      subtitle="Trial · friends"
      onBack={onBack}
      actions={gate === 'on' ? <StatusIndicator label="Friends’ meals by protein" busy={friends.loading} error={friends.data ? friends.error : null} onRetry={refresh} /> : undefined}
    >
      <TabPanel refreshing={friends.refreshing} onRefresh={gate === 'on' ? refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' ? (
            <ReadFailedCard
              title="Couldn’t load your friends"
              loading={friends.refreshing}
              onRetry={refresh}
            />
          ) : shown === 'empty' ? (
            <StateCard title="No friends yet" message="Friends you add show here once they choose to share their saved meals." />
          ) : (
            <>
              {mounted.map((friend) => (
                <MealsReader key={friend.friendshipId} friend={friend} report={report} />
              ))}
              <AppText variant="caption" tone="muted">
                {reading ? 'Reading your friends’ meals…' : rows.length === 0 ? 'No meals to list.' : `${plural(rows.length, 'meal', 'meals')} from ${plural(sharers, 'friend', 'friends')}.`}
              </AppText>
              {rows.length === 0 ? (
                reading ? null : <StateCard title={NO_MEALS_TITLE} message={NO_MEALS_LINE} />
              ) : (
                <Card padded={false}>
                  {rows.map((row, index) => (
                    <ListRow
                      key={row.key}
                      title={row.title}
                      subtitle={row.subtitle}
                      accessibilityLabel={row.spoken}
                      divider={index !== rows.length - 1}
                      onPress={links?.friendMeals ? () => links.friendMeals?.(row.userId) : undefined}
                    />
                  ))}
                </Card>
              )}
              <AppText variant="caption" tone="muted">{MEALS_NOTE}</AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
