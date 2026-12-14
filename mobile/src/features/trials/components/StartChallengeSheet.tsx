import { useEffect, useState } from 'react';
import { AppButton, AppText, Avatar, Icon, ListRow, SegmentedControl, Sheet, Stack } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { CHALLENGE_MAX_MEMBERS, type ChallengeMetric } from '@trainingai/shared/validation/friend-challenges';
import type { acceptedFriends } from '../data/friend-compare';
import { METRIC_LABEL, metricSentence } from '../data/friend-challenges';
import { useChallengeWrites } from '../data/useFriendChallenges';

type Friend = ReturnType<typeof acceptedFriends>[number];

/**
 * Trial: start a 7-day challenge from a friend's row. The friend you tapped is already picked; add up to
 * three more. What is sent is the measure and the friends, never a figure: the server counts the workouts.
 */
export function StartChallengeSheet({
  visible,
  onClose,
  friends,
  startWith,
  onStarted,
}: {
  visible: boolean;
  onClose: () => void;
  friends: readonly Friend[];
  /** The friend whose row was tapped. */
  startWith: string | null;
  onStarted?: () => void;
}) {
  const { theme } = useTheme();
  const writes = useChallengeWrites();
  const [metric, setMetric] = useState<ChallengeMetric>('sessions');
  const [picked, setPicked] = useState<string[]>([]);
  useEffect(() => {
    if (visible) {
      setPicked(startWith ? [startWith] : []);
      setMetric('sessions');
      writes.clearProblem();
    }
    // Opening on another friend starts a fresh pick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, startWith]);
  const limitText = `Up to ${CHALLENGE_MAX_MEMBERS - 1} friends per challenge`;
  const full = picked.length >= CHALLENGE_MAX_MEMBERS - 1;
  const toggle = (id: string) =>
    setPicked((now) => (now.includes(id) ? now.filter((other) => other !== id) : now.length >= CHALLENGE_MAX_MEMBERS - 1 ? now : [...now, id]));
  const start = async () => {
    if (await writes.run('create', 'create', (actions) => actions.create(metric, picked))) {
      onStarted?.();
      onClose();
    }
  };
  return (
    <Sheet visible={visible} title="Start a challenge" onClose={onClose}>
      <Stack gap="md">
        <AppText variant="label">Measure</AppText>
        <SegmentedControl
          label="Challenge measure"
          value={metric}
          onChange={setMetric}
          options={[
            { value: 'sessions', label: METRIC_LABEL.sessions },
            { value: 'volume', label: METRIC_LABEL.volume },
          ]}
        />
        <AppText variant="caption" tone="muted">
          {metricSentence(metric)}. Seven days from today, counted from finished workouts.
        </AppText>
        <AppText variant="label">Friends ({picked.length} of {CHALLENGE_MAX_MEMBERS - 1})</AppText>
        {friends.map((friend, index) => {
          const on = picked.includes(friend.id);
          return (
            <ListRow
              key={friend.id}
              title={friend.name}
              leading={<Avatar name={friend.name} uri={friend.avatar} size={theme.sizes.touchTarget} />}
              trailing={on ? <Icon name="check" tone="brand" /> : undefined}
              checked={on}
              disabled={writes.busyKey !== null || (!on && full)}
              onPress={() => toggle(friend.id)}
              accessibilityLabel={`${on ? 'Remove' : 'Invite'} ${friend.name}`}
              divider={index < friends.length - 1}
              disabledHint={!on && full ? limitText : ''}
            />
          );
        })}
        {full && (
          <AppText variant="caption" tone="muted">
            {limitText}
          </AppText>
        )}
        {writes.problem && (
          <AppText variant="micro" tone="danger" accessibilityRole="alert">
            {writes.problem.text}
          </AppText>
        )}
        <AppText variant="caption" tone="muted">
          Everyone in it sees each other’s one figure for the seven days, nothing else. They can say no, and it ends for anyone who stops being your friend.
        </AppText>
        <AppButton
          title="Start challenge"
          disabled={picked.length === 0}
          busy={writes.busyKey === 'create'}
          onPress={() => void start()}
        />
      </Stack>
    </Sheet>
  );
}
