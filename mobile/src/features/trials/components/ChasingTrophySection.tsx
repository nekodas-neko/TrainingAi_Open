import { AppText, Card, Skeleton, Stack } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { achievementsSpec } from '../../rewards/data/models';
import { InlineRetry } from './InlineRetry';
import { useRefreshOn } from './useRefreshOn';
import { CHASED_JUDGED_LINE, CHASED_NONE, CHASED_NOTE, chasedCount, chasedFriendNone, chasedLead, chasedTogether } from '../data/chasing-trophy';
import { COMPARE_FAILED } from '../data/friend-compare';
import { spokenCard } from '../data/spoken';
import { useTrialResource } from '../data/useTrialResource';

type Achievement = { id: string; name: string; category: string; unlocked: boolean; progress: number; goal: number; current: number };

/**
 * What neither of you has unlocked yet, with your own progress. Reads only your own achievements (a view the app
 * already reads) beside the friend's list the screen read. `judgedWithoutRead` is the friend profile's own marker
 * that its trophies were judged with a read missing; `onRetry` reads the profile again.
 */
export function ChasingTrophy({
  friendName,
  achievements,
  judgedWithoutRead,
  onRetry,
  refreshToken,
}: {
  friendName: string;
  achievements: readonly Achievement[];
  judgedWithoutRead: boolean;
  onRetry: () => void;
  refreshToken: number;
}) {
  const { theme } = useTheme();
  const mine = useTrialResource(achievementsSpec, 'on');
  useRefreshOn(refreshToken, mine.refresh);
  const heading = <AppText variant="heading">Neither of you has yet</AppText>;
  if (!mine.data) {
    return mine.error ? (
      <Card>
        {heading}
        <InlineRetry failure={mine.error} message={COMPARE_FAILED} onRetry={mine.refresh} what="the shared achievements" />
      </Card>
    ) : (
      <Card>
        <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
      </Card>
    );
  }
  if (judgedWithoutRead || (mine.data.degraded?.length ?? 0) > 0) {
    return (
      <Card>
        {heading}
        <InlineRetry failure={mine.error}
          message={CHASED_JUDGED_LINE}
          onRetry={() => {
            mine.refresh();
            onRetry();
          }}
          what="the shared achievements"
        />
      </Card>
    );
  }
  if (achievements.length === 0) {
    return (
      <Card>
        {heading}
        <AppText tone="muted">{chasedFriendNone(friendName)}</AppText>
      </Card>
    );
  }
  const groups = chasedTogether(mine.data.achievements, achievements);
  const total = chasedCount(groups);
  return (
    <Card>
      {heading}
      {total === 0 ? (
        <AppText tone="muted">{CHASED_NONE}</AppText>
      ) : (
        <Stack gap="md">
          <AppText>{chasedLead(total)}</AppText>
          {groups.map((group) => (
            <Stack key={group.category} gap="xs" accessible accessibilityLabel={spokenCard(group.category, group.text)}>
              <AppText variant="eyebrow" tone="muted">
                {group.category}
              </AppText>
              <AppText variant="caption" style={{ fontVariant: ['tabular-nums'] }}>
                {group.text}
              </AppText>
            </Stack>
          ))}
        </Stack>
      )}
      <AppText variant="caption" tone="muted">
        {CHASED_NOTE}
      </AppText>
    </Card>
  );
}
