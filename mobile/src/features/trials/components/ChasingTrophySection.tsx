import { AppText, Card, Skeleton, Stack } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { achievementsSpec } from '../../rewards/data/models';
import { InlineRetry } from './InlineRetry';
import { CHASED_JUDGED_LINE, CHASED_NONE, CHASED_NOTE, chasedCount, chasedFriendNone, chasedLead, chasedTogether } from '../data/chasing-trophy';
import { COMPARE_FAILED } from '../data/friend-compare';
import { spokenCard } from '../data/spoken';
import { useTrialGateQuiet } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';

type Achievement = { id: string; name: string; category: string; unlocked: boolean; progress: number; goal: number; current: number };

/**
 * Chasing the same trophy, on a friend's profile. Draws nothing unless the Trial is on, and then reads only your own
 * achievements (a view the app already reads) beside the friend's list already on screen; it asks for nothing more.
 * `judgedWithoutRead` is the profile's own marker that its trophies were judged with a read missing; `onRetry` reads the
 * profile again.
 */
export function ChasingTrophySection(props: {
  friendName: string;
  achievements: readonly Achievement[];
  judgedWithoutRead: boolean;
  onRetry: () => void;
}) {
  return useTrialGateQuiet('chasing-trophy') === 'on' ? <ChasingTrophy {...props} /> : null;
}

function ChasingTrophy({ friendName, achievements, judgedWithoutRead, onRetry }: Parameters<typeof ChasingTrophySection>[0]) {
  const { theme } = useTheme();
  const mine = useTrialResource(achievementsSpec, 'on');
  const heading = (
    <>
      <AppText variant="heading">Chasing the same trophy</AppText>
      <AppText variant="micro" tone="muted">
        Trial · achievements you and {friendName} have not unlocked
      </AppText>
    </>
  );
  if (!mine.data) {
    return mine.error ? (
      <Card>
        {heading}
        <InlineRetry message={COMPARE_FAILED} onRetry={mine.refresh} what="the shared achievements" />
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
        <InlineRetry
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
