import { AppText, Card, Skeleton } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { compareProfileSpec } from '../data/friend-compare';
import { useTrialResource } from '../data/useTrialResource';
import { ChasingTrophy } from './ChasingTrophySection';
import { CollectionCompare } from './FriendCompareSections';
import { InlineRetry } from './InlineRetry';
import { useRefreshOn } from './useRefreshOn';

/** What one of you has unlocked and the other hasn't, then what neither has yet. */
export function CompareAchievementsTab({ friendId, friendName, refreshToken }: { friendId: string; friendName: string; refreshToken: number }) {
  const { theme } = useTheme();
  const profile = useTrialResource(compareProfileSpec(friendId), 'on', { dropOnLeave: true });
  useRefreshOn(refreshToken, profile.refresh);
  if (profile.notFound) return <AppText tone="muted">{friendName} isn’t sharing achievements with you.</AppText>;
  if (!profile.data) {
    return profile.error ? (
      <Card>
        <InlineRetry failure={profile.error} message={`Couldn’t load ${friendName}’s achievements.`} onRetry={profile.refresh} what="the achievements" />
      </Card>
    ) : (
      <Card>
        <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
      </Card>
    );
  }
  const shared = { friendName, achievements: profile.data.achievements, refreshToken };
  return (
    <>
      <CollectionCompare {...shared} trophyCase={profile.data.trophyCase} />
      <ChasingTrophy {...shared} judgedWithoutRead={(profile.data.degraded?.length ?? 0) > 0} onRetry={profile.refresh} />
    </>
  );
}
