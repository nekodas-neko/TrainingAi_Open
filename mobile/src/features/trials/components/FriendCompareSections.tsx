import { todayInTz } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { shownTrophyIds } from '@trainingai/shared/achievement-display';
import { AppText, Card, Skeleton, Stack } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { achievementsSpec } from '../../rewards/data/models';
import { trophyPinsSpec } from '../../rewards/data/trophy';
import { streakDataSpec } from '../../workouts/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { InlineRetry } from './InlineRetry';
import { useRefreshOn } from './useRefreshOn';
import { COMPARE_FAILED, collectionCompare, type CollectionSide } from '../data/friend-compare';
import { friendDays, ownDays, together, togetherFeedSpec } from '../data/together-days';
import { useTrialResource } from '../data/useTrialResource';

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

function CompareFailed({ failure, onRetry }: { failure: unknown; onRetry: () => void }) {
  return (
    <Card>
      <InlineRetry failure={failure} message={COMPARE_FAILED} onRetry={onRetry} what="the comparison" />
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
 * Achievements and trophies: what you both have and what only one of you has. Reads only your own achievements
 * and trophy pins (views the app already reads) beside the friend's profile the screen read.
 */
export function CollectionCompare({
  friendName,
  achievements,
  trophyCase,
  refreshToken,
}: {
  friendName: string;
  achievements: readonly Achievement[];
  trophyCase: readonly string[];
  refreshToken: number;
}) {
  const { theme } = useTheme();
  const mine = useTrialResource(achievementsSpec, 'on');
  const pins = useTrialResource(trophyPinsSpec, 'on');
  useRefreshOn(refreshToken, () => { mine.refresh(); pins.refresh(); });
  if (!mine.data || !pins.data) {
    return mine.error || pins.error ? (
      <CompareFailed failure={[mine.error, pins.error]} onRetry={() => { mine.refresh(); pins.refresh(); }} />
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
      <AppText variant="heading">What you have unlocked</AppText>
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
 * The days in the last 8 weeks you both trained. The friend's side is only the dates of the finished sessions the
 * feed already returns to accepted friends, held in memory and never saved. Your side is your own trained days.
 * The screen draws it only for someone in your accepted friends.
 */
export function TogetherDays({ userId, friendName, refreshToken }: { userId: string; friendName: string; refreshToken: number }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const feed = useTrialResource(togetherFeedSpec, 'on', { dropOnLeave: true });
  const mine = useTrialResource(streakDataSpec, 'on');
  useRefreshOn(refreshToken, () => { feed.refresh(); mine.refresh(); });
  if (!feed.data || !mine.data) {
    return feed.error || mine.error ? (
      <CompareFailed failure={[feed.error, mine.error]} onRetry={() => { feed.refresh(); mine.refresh(); }} />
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
      <AppText variant="heading">{result.line}</AppText>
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
