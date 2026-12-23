import { useMemo, useState } from 'react';
import { z } from 'zod';
import {
  AppButton,
  AppText,
  Avatar,
  Card,
  ConfirmationCard,
  IconButton,
  ListRow,
  Notice,
  Sheet,
  Stack,
  StatusIndicator,
  TextField,
} from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutDraft } from '../../workouts/data/useWorkoutDraft';
import { useWorkoutAction } from '../../workouts/data/useWorkoutAction';
import { SocialActions } from '../data/SocialActions';
import { YourCode } from './YourCode';
import { friendName, pendingRequests, type Friendship } from '../data/models';
import { acceptedFriends } from '../../trials/data/friend-compare';
import { useTrialGateQuiet } from '../../trials/data/useTrials';
import { StartChallengeSheet } from '../../trials/components/StartChallengeSheet';
import { FRIEND_REQUEST_ANSWER } from '@trainingai/shared/friend-request-answer';
export function ManageFriendsSheet({
  visible,
  onClose,
  rows,
  openProfile,
}: {
  visible: boolean;
  onClose: () => void;
  rows: Friendship[];
  openProfile: (id: string) => void;
}) {
  const draft = useWorkoutDraft('friend-request', z.object({ value: z.string().max(320) }), {
      value: '',
    }),
    action = useWorkoutAction(),
    { theme } = useTheme();
  // The Friends' challenges trial (#4694): off, the rows are the ones they have always been and nothing is read.
  const challengesOn = useTrialGateQuiet('friends-challenges') === 'on';
  const [challengeWith, setChallengeWith] = useState<string | null>(null);
  const [challengeStarted, setChallengeStarted] = useState(false);
  const [removing, setRemoving] = useState<Friendship | null>(null);
  const service = useMemo(
    () => (draft.resources ? new SocialActions(draft.resources) : null),
    [draft.resources],
  );
  const { incoming, outgoing } = pendingRequests(rows),
    accepted = rows.filter((row) => row.status === 'accepted');
  async function change(
    kind: 'add' | 'accept' | 'decline' | 'remove',
    value: string,
    row?: Friendship,
  ) {
    if (!service) {
      return false;
    }
    let answer: string | null = null;
    return action.run(
      async () => {
        answer = await service.change(kind, value, row);
        if (kind === 'add') {
          draft.setValue({ value: '' });
        }
      },
      kind === 'add'
        ? () => answer ?? FRIEND_REQUEST_ANSWER
        : kind === 'accept'
          ? 'Friend request accepted.'
          : kind === 'decline'
            ? 'Request declined.'
            : 'Friendship updated.',
    );
  }
  return (
    <>
      <Sheet fullHeight visible={visible} title="Manage Friends" onClose={onClose}>
        <Stack direction="row" align="center">
          <AppText variant="label" style={{ flex: 1 }}>
            Add friend
          </AppText>
          <StatusIndicator
            label="Friend requests"
            error={action.error ?? draft.error}
            message={action.message}
            busy={action.busy}
          />
        </Stack>
        <TextField
          label="Email or friend code"
          value={draft.value.value}
          onChangeText={(value) => draft.setValue({ value })}
          maxLength={320}
          autoCapitalize="none"
          autoCorrect={false}
          editable={draft.ready && !action.busy}
        />
        <AppButton
          title="Send request"
          disabled={!draft.ready || !draft.value.value.trim()}
          busy={action.busy}
          onPress={() => void change('add', draft.value.value)}
        />
        <YourCode />
        {!!incoming.length && (
          <>
            <AppText variant="eyebrow" tone="muted">
              Requests ({incoming.length})
            </AppText>
            {incoming.map((row) => (
              <Card key={row.id}>
                <Stack direction="row" align="center">
                  <Avatar
                    name={friendName(row)}
                    uri={row.otherUser.avatar}
                    size={theme.sizes.touchTarget}
                  />
                  <Stack style={{ flex: 1 }} gap="xxs">
                    <AppText variant="label">{friendName(row)}</AppText>
                    {row.otherUser.friendCode && (
                      <AppText variant="micro" tone="muted">
                        {row.otherUser.friendCode}
                      </AppText>
                    )}
                  </Stack>
                  <IconButton
                    icon="check"
                    label={`Accept ${friendName(row)}`}
                    disabled={action.busy}
                    onPress={() => void change('accept', row.id, row)}
                  />
                  <IconButton
                    icon="close"
                    label={`Decline ${friendName(row)}`}
                    disabled={action.busy}
                    onPress={() => void change('decline', row.id, row)}
                  />
                </Stack>
              </Card>
            ))}
          </>
        )}
        {!!outgoing.length && (
          <>
            <AppText variant="eyebrow" tone="muted">
              Sent
            </AppText>
            {outgoing.map((row) => (
              <Card key={row.id}>
                <Stack direction="row" align="center">
                  <Avatar name="?" size={theme.sizes.touchTarget} />
                  <Stack style={{ flex: 1 }} gap="xxs">
                    <AppText variant="label">Request sent</AppText>
                    <AppText variant="caption" tone="muted">
                      {row.otherUser.displayName ?? 'Waiting for them to accept'}
                    </AppText>
                  </Stack>
                  <IconButton
                    icon="close"
                    label="Cancel request"
                    disabled={action.busy}
                    onPress={() => void change('remove', row.id, row)}
                  />
                </Stack>
              </Card>
            ))}
          </>
        )}
        <AppText variant="eyebrow" tone="muted">
          Friends ({accepted.length})
        </AppText>
        {!accepted.length && (
          <AppText variant="caption" tone="muted">
            No friends yet
          </AppText>
        )}
        {challengesOn && challengeStarted && (
          <AppText variant="caption" tone="muted" accessibilityLiveRegion="polite">
            Challenge started. It’s in More → Trials → Friends’ challenges.
          </AppText>
        )}
        {accepted.map((row) => (
          <Card key={row.id}>
            <Stack direction="row" align="center">
              <Stack style={{ flex: 1 }}>
                <ListRow
                  title={friendName(row)}
                  subtitle={row.otherUser.friendCode ?? undefined}
                  leading={
                    <Avatar
                      name={friendName(row)}
                      uri={row.otherUser.avatar}
                      size={theme.sizes.touchTarget}
                    />
                  }
                  onPress={() => {
                    onClose();
                    openProfile(row.otherUser.id);
                  }}
                />
              </Stack>
              {challengesOn && (
                <IconButton
                  icon="swords"
                  label={`Challenge ${friendName(row)}`}
                  disabled={action.busy}
                  onPress={() => setChallengeWith(row.otherUser.id)}
                />
              )}
              <IconButton
                icon="delete"
                label={`Remove ${friendName(row)}`}
                disabled={action.busy}
                onPress={() => {
                  // The confirm shows this sheet's last error, which may be about someone else.
                  action.clear();
                  setRemoving(row);
                }}
              />
            </Stack>
          </Card>
        ))}
      </Sheet>
      <Sheet visible={removing !== null} title="Manage Friends" onClose={() => setRemoving(null)}>
        {action.error && <Notice title="Manage Friends" message={action.error} />}
        {removing && (
          <ConfirmationCard
            title={`Remove ${friendName(removing)}?`}
            message={`You and ${friendName(removing)} come off each other’s friends list and leaderboard. You can send a new request later.`}
            confirmLabel="Remove"
            cancelLabel="Keep it"
            danger
            busy={action.busy}
            onConfirm={async () => {
              if (await change('remove', removing.id, removing)) setRemoving(null);
            }}
            onCancel={() => setRemoving(null)}
          />
        )}
      </Sheet>
      {challengesOn && (
        <StartChallengeSheet
          visible={challengeWith !== null}
          startWith={challengeWith}
          friends={acceptedFriends(rows)}
          onClose={() => setChallengeWith(null)}
          onStarted={() => setChallengeStarted(true)}
        />
      )}
    </>
  );
}
