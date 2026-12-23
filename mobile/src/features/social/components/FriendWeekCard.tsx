import { startOfWeekInTz, toAestDay } from '@trainingai/shared/date-utils';
import { View } from 'react-native';
import { AppText, Card, Stack } from '../../../shared/ui';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { leaderboardSpec, rankLabel, rankValue, type Metric } from '../data/models';

const FIGURES: [Metric, string][] = [
  ['sessions', 'Sessions'],
  ['volume', 'Volume'],
  ['streak', 'Streak'],
];

/**
 * "This week" on a friend's profile: the friend's row of the leaderboard's This Week tab, through the
 * same two functions, so the numbers and the words cannot differ from it. The leaderboard holds only
 * accepted friends and you, so nothing is shown for anyone else. A saved answer from an earlier week,
 * or one whose re-read failed, is not "this week" and is not shown. Until there is one, the card's
 * space is held so nothing below it jumps. Renders `children`, the lifetime figures, under it.
 */
export function FriendWeekCard({ userId, children }: { userId: string; children: React.ReactNode }) {
  const leaderboard = useWorkoutResource(leaderboardSpec);
  const timezone = leaderboard.resources?.connection.timezone ?? undefined;
  const readAt = leaderboard.resources?.readAt(leaderboardSpec) ?? null;
  const current =
    !leaderboard.error && readAt !== null && toAestDay(new Date(readAt), timezone) >= startOfWeekInTz(timezone);
  const entry = current ? leaderboard.data?.entries.find((row) => row.userId === userId && !row.isSelf) : undefined;
  const waiting = !current && !leaderboard.error;
  const card = (
    <Card tone="brand">
      <Stack gap="sm">
        <AppText variant="label">This week</AppText>
        <Stack direction="row" gap="xs">
          {FIGURES.map(([metric, label]) => {
            const value = entry ? rankLabel(rankValue(entry, 'weekly', metric), 'weekly', metric) : ' ';
            return (
              <Stack key={metric} style={{ flex: 1 }} gap="xxs" accessible accessibilityLabel={metric === 'streak' ? `Current streak: ${value}` : `${label} this week: ${value}`}>
                <AppText variant="heading" numberOfLines={1} adjustsFontSizeToFit>
                  {value}
                </AppText>
                <AppText variant="micro" tone="muted">
                  {label}
                </AppText>
              </Stack>
            );
          })}
        </Stack>
      </Stack>
    </Card>
  );
  return (
    <>
      {entry && card}
      {waiting && (
        <View aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ opacity: 0 }}>
          {card}
        </View>
      )}
      {(entry || waiting) && (
        <AppText variant="eyebrow" tone="muted">
          All time
        </AppText>
      )}
      {children}
    </>
  );
}
