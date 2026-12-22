import { plural } from '@trainingai/shared/format/plural';
import { AppText, Avatar, Card, Icon, ListRow, StateCard } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import type { acceptedFriends } from '../data/friend-compare';

/**
 * The list a comparison trial opens with: the comparison itself sits on each friend's profile, so this
 * only says so and takes you there.
 */
export function FriendPicker({
  friends,
  intro,
  openProfile,
}: {
  friends: ReturnType<typeof acceptedFriends>;
  intro: string;
  openProfile: (id: string) => void;
}) {
  const { theme } = useTheme();
  if (friends.length === 0) {
    return <StateCard title="No friends yet" message="Add a friend and their profile will show the comparison." />;
  }
  return (
    <>
      <AppText tone="muted">{intro}</AppText>
      <Card padded={false}>
        {friends.map((friend, index) => (
          <ListRow
            key={friend.id}
            leading={<Avatar name={friend.name} uri={friend.avatar} size={theme.sizes.touchTarget} />}
            title={friend.name}
            trailing={<Icon name="forward" tone="muted" />}
            onPress={() => openProfile(friend.id)}
            divider={index < friends.length - 1}
            accessibilityLabel={`Open ${friend.name}’s profile`}
          />
        ))}
      </Card>
      <AppText variant="caption" tone="muted">
        {plural(friends.length, 'friend', 'friends')}
      </AppText>
    </>
  );
}
