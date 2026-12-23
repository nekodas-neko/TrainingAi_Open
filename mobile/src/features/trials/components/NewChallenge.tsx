import { useState } from 'react';
import { AppButton, AppText, Skeleton } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { friendsSpec } from '../../social/data/models';
import { acceptedFriends } from '../data/friend-compare';
import type { useChallengeWrites } from '../data/useFriendChallenges';
import { useTrialResource } from '../data/useTrialResource';
import { InlineRetry } from './InlineRetry';
import { StartChallengeSheet } from './StartChallengeSheet';

/** The start sheet, with no one picked yet. The friends list is read once the button has been pressed. */
export function NewChallenge({ writes, onClose, onStarted }: { writes: ReturnType<typeof useChallengeWrites>; onClose: () => void; onStarted: () => void }) {
  const { theme } = useTheme();
  const friends = useTrialResource(friendsSpec, 'on');
  const [open, setOpen] = useState(true);
  const accepted = acceptedFriends(friends.data?.friendships);
  const close = () => {
    setOpen(false);
    onClose();
  };
  if (!friends.data) {
    return friends.error ? (
      <InlineRetry message="Couldn’t load your friends." onRetry={friends.refresh} what="your friends" />
    ) : (
      <Skeleton style={{ height: theme.sizes.touchTarget }} />
    );
  }
  if (accepted.length === 0) {
    return (
      <>
        <AppText tone="muted">A challenge needs a friend. Add one in More → Friends.</AppText>
        <AppButton title="Close" variant="ghost" onPress={close} />
      </>
    );
  }
  return <StartChallengeSheet visible={open} startWith={null} friends={accepted} onClose={close} onStarted={onStarted} writes={writes} />;
}
