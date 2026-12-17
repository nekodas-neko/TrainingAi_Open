import { formatDateDisplay, todayInTz } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { shownTrophyIds } from '@trainingai/shared/achievement-display';
import { AppText, Card, Skeleton, Stack } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { achievementsSpec } from '../../rewards/data/models';
import { trophyPinsSpec } from '../../rewards/data/trophy';
import { recordsSpec, streakDataSpec } from '../../workouts/data/models';
import { friendsSpec } from '../../social/data/models';
import { friendshipWith } from '../../social/data/friend-meals';
import { oneRmTextIn } from '../../workouts/logging/preferences';
import { useWeightUnitsByName } from '../../workouts/logging/WorkoutJournalProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { InlineRetry } from './InlineRetry';
import { COMPARE_FAILED, collectionCompare, friendLiftsSpec, liftPairs, type CollectionSide } from '../data/friend-compare';
import { TOGETHER_WEEKS, friendDays, ownDays, together, togetherFeedSpec } from '../data/together-days';
import { useTrialGateQuiet } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { useDropUnreadOnLeave } from '../data/useDropUnread';

type Achievement = { id: string; name: string; category: string; unlocked: boolean; xpReward: number };

const line = (label: string, names: readonly string[]) =>
  names.length > 0 ? (
    <AppText variant="caption">
      <AppText variant="caption" tone="muted">
        {label}:{' '}
      </AppText>
      {names.join(', ')}
    </AppText>
  ) : null;

function CompareFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <Card>
      <InlineRetry message={COMPARE_FAILED} onRetry={onRetry} what="the comparison" />
    </Card>
  );
}

function Sides({ side, friend }: { side: CollectionSide; friend: string }) {
  return (
    <>
      {line('You both have', side.both)}
      {line('Only you', side.onlyMine)}
      {line(`Only ${friend}`, side.onlyTheirs)}
    </>
  );
}

/**
 * Collection side by side, on a friend's profile. Draws nothing unless the trial is on, and then reads
 * only your own achievements and trophy pins (views the app already reads) beside the friend's profile
 * already on screen.
 */
export function CollectionCompareSection(props: {
  friendName: string;
  achievements: readonly Achievement[];
  trophyCase: readonly string[];
}) {
  return useTrialGateQuiet('collection-compare') === 'on' ? <CollectionCompare {...props} /> : null;
}

function CollectionCompare({
  friendName,
  achievements,
  trophyCase,
}: {
  friendName: string;
  achievements: readonly Achievement[];
  trophyCase: readonly string[];
}) {
  const { theme } = useTheme();
  const mine = useTrialResource(achievementsSpec, 'on');
  const pins = useTrialResource(trophyPinsSpec, 'on');
  if (!mine.data || !pins.data) {
    return mine.error || pins.error ? (
      <CompareFailed onRetry={() => { mine.refresh(); pins.refresh(); }} />
    ) : (
      <Card>
        <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
      </Card>
    );
  }
  const myTrophies = shownTrophyIds(
    mine.data.achievements.filter((row) => row.unlocked),
    pins.data.pins,
  );
  const result = collectionCompare(mine.data.achievements, achievements, myTrophies, trophyCase);
  const empty = result.groups.length === 0 && result.trophies.both.length + result.trophies.onlyMine.length + result.trophies.onlyTheirs.length === 0;
  return (
    <Card>
      <AppText variant="heading">Collection side by side</AppText>
      <AppText variant="micro" tone="muted">
        Trial · unlocked achievements, you and {friendName}
      </AppText>
      {empty ? (
        <AppText tone="muted">Neither of you has an achievement unlocked yet.</AppText>
      ) : (
        <Stack gap="md">
          {result.groups.map((group) => (
            <Stack key={group.category} gap="xs">
              <AppText variant="eyebrow" tone="muted">
                {group.category}
              </AppText>
              <Sides side={group} friend={friendName} />
            </Stack>
          ))}
          {result.trophies.both.length + result.trophies.onlyMine.length + result.trophies.onlyTheirs.length > 0 && (
            <Stack gap="xs">
              <AppText variant="eyebrow" tone="muted">
                Trophy case
              </AppText>
              <Sides side={result.trophies} friend={friendName} />
            </Stack>
          )}
        </Stack>
      )}
    </Card>
  );
}

/**
 * Lift compare, on a friend's profile. Draws nothing unless the trial is on. It asks the server for the
 * friend's best lifts (accepted friends only); a friend no longer in your list answers "not found" and the
 * section disappears with whatever it held.
 */
export function LiftCompareSection({ userId, friendName }: { userId: string; friendName: string }) {
  return useTrialGateQuiet('lift-compare') === 'on' ? <LiftCompare userId={userId} friendName={friendName} /> : null;
}

function LiftCompare({ userId, friendName }: { userId: string; friendName: string }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const unitOfLift = useWeightUnitsByName();
  const mine = useTrialResource(recordsSpec, 'on');
  const theirsSpec = friendLiftsSpec(userId);
  const theirs = useTrialResource(theirsSpec, 'on');
  useDropUnreadOnLeave(theirsSpec);
  // A friend who has been removed (or never was) answers 404: nothing of theirs is shown, even from a held copy.
  if (theirs.notFound) return null;
  if (!mine.data || !theirs.data) {
    return mine.error || theirs.error ? (
      <CompareFailed onRetry={() => { mine.refresh(); theirs.refresh(); }} />
    ) : (
      <Card>
        <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
      </Card>
    );
  }
  const rows = liftPairs(mine.data.records, theirs.data.lifts, timezone);
  const shown = (kg: number, day: string, name: string) =>
    `${oneRmTextIn(kg, 'weighted', unitOfLift(name))}${day ? ` · ${formatDateDisplay(day, 'short')}` : ''}`;
  return (
    <Card>
      <AppText variant="heading">Lift compare</AppText>
      <AppText variant="micro" tone="muted">
        Trial · best estimated one-rep max, you and {friendName}
      </AppText>
      {rows.length === 0 ? (
        <AppText tone="muted">You do not log any of the same exercises yet.</AppText>
      ) : (
        <Stack gap="md">
          {rows.map((row) => (
            <Stack key={row.key} gap="xs">
              <AppText variant="label">{row.exercise}</AppText>
              <Stack direction="row" justify="space-between">
                <AppText variant="caption" style={{ fontVariant: ['tabular-nums'] }}>
                  You: {shown(row.mineKg, row.mineDay, row.exercise)}
                </AppText>
              </Stack>
              <AppText variant="caption" style={{ fontVariant: ['tabular-nums'] }}>
                {friendName}: {shown(row.theirKg, row.theirDay, row.exercise)}
              </AppText>
            </Stack>
          ))}
        </Stack>
      )}
    </Card>
  );
}

/**
 * Together days, on a friend's profile. Draws nothing unless the trial is on and the two of you are accepted
 * friends in your own friends list; the friend's side is only the dates of the finished sessions the feed
 * already returns to accepted friends, held in memory and never saved. Your side is your own trained days.
 */
export function TogetherDaysSection({ userId, friendName }: { userId: string; friendName: string }) {
  return useTrialGateQuiet('together-days') === 'on' ? <TogetherDays userId={userId} friendName={friendName} /> : null;
}

function TogetherDays({ userId, friendName }: { userId: string; friendName: string }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const friends = useTrialResource(friendsSpec, 'on');
  const feed = useTrialResource(togetherFeedSpec, 'on');
  useDropUnreadOnLeave(togetherFeedSpec);
  const mine = useTrialResource(streakDataSpec, 'on');
  // No longer (or never) an accepted friend: nothing is shown, even from a held copy of the feed.
  if (friends.data && !friendshipWith(friends.data.friendships, userId)) return null;
  if (!friends.data || !feed.data || !mine.data) {
    return friends.error || feed.error || mine.error ? (
      <CompareFailed onRetry={() => { friends.refresh(); feed.refresh(); mine.refresh(); }} />
    ) : (
      <Card>
        <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
      </Card>
    );
  }
  const today = todayInTz(timezone);
  const result = together(ownDays(mine.data.trainedDays, today), friendDays(feed.data.events, userId, today, timezone), friendName);
  return (
    <Card accessible accessibilityLabel={result.spoken}>
      <AppText variant="heading">Together days</AppText>
      <AppText variant="micro" tone="muted">
        Trial · last {TOGETHER_WEEKS} weeks, you and {friendName}
      </AppText>
      <AppText>{result.line}</AppText>
      <AppText variant="caption" tone="muted">
        You trained on {plural(result.yours, 'day', 'days')} and {friendName} on {plural(result.theirs, 'day', 'days')}.
      </AppText>
      {result.daysText ? <AppText variant="caption">{result.daysText}</AppText> : null}
      <AppText variant="caption" tone="muted">
        {result.note}
      </AppText>
    </Card>
  );
}
