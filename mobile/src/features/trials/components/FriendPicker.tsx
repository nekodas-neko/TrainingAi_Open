import { plural } from '@trainingai/shared/format/plural';
import { AppText, Avatar, Card, Icon, ListRow, StateCard } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import type { acceptedFriends } from '../data/friend-compare';

/** The friends a comparison can be opened with. */
export function FriendPicker({
  friends,
  onPick,
}: {
  friends: ReturnType<typeof acceptedFriends>;
  onPick: (id: string) => void;
}) {
  const { theme } = useTheme();
  if (friends.length === 0) {
    return <StateCard title="No friends yet" message="Add a friend to compare with them here." />;
  }
  return (
    <>
      <AppText tone="muted">Pick a friend to compare with.</AppText>
      <Card padded={false}>
        {friends.map((friend, index) => (
          <ListRow
            key={friend.id}
            leading={<Avatar name={friend.name} uri={friend.avatar} size={theme.sizes.touchTarget} />}
            title={friend.name}
            trailing={<Icon name="forward" tone="muted" />}
            onPress={() => onPick(friend.id)}
            divider={index < friends.length - 1}
            accessibilityLabel={`Compare with ${friend.name}`}
          />
        ))}
      </Card>
      <AppText variant="caption" tone="muted">
        {plural(friends.length, 'friend', 'friends')}
      </AppText>
    </>
  );
}
