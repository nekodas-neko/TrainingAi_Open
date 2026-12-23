import { useState } from 'react';
import type { StrengthLift } from '@trainingai/shared/health/strength-standards';
import { AppButton, AppText, Card, Stack, TextField } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { friendsSpec } from '../../social/data/models';
import { acceptedFriends, friendLiftsSpec } from '../data/friend-compare';
import {
  TARGETS_LOCAL_NOTE,
  TARGETS_NOTE,
  friendBestKg,
  progressLine,
  targetCaption,
  targetKgFromInput,
  targetRows,
  type Target,
} from '../data/lift-targets';
import type { LiftBest } from '../data/record-age';
import type { TrialGate } from '../data/trial-state';
import { useRefreshOn } from './useRefreshOn';
import { useTrialResource } from '../data/useTrialResource';

type Props = {
  lift: StrengthLift;
  label: string;
  best: LiftBest | null;
  target: Target | null;
  unit: 'kg' | 'lb';
  today: string;
  gate: TrialGate;
  onSet: (target: Target) => void;
  onClear: () => void;
  /** Bumped by pull to refresh. */
  refreshToken: number;
};

type FriendLifts = { exerciseName: string; estimated1rm: number }[] | null;

/**
 * The chosen lift's target, typed or a friend's best. The friends list is read only for a friend target or
 * once the editor is open, and one friend's lifts only for a target that names an accepted friend (held in
 * memory only). Nothing about the target is ever sent.
 */
export function LiftTarget(props: Props) {
  const { target, gate } = props;
  const [editing, setEditing] = useState(false);
  const wantsFriends = editing || target?.kind === 'friend';
  const friendsRead = useTrialResource(friendsSpec, wantsFriends ? gate : 'loading');
  const friends = acceptedFriends(friendsRead.data?.friendships);
  const friendId = target?.kind === 'friend' && friends.some((friend) => friend.id === target.friendId) ? target.friendId : null;
  const body = { ...props, friends, editing, setEditing, friendsFailed: !!friendsRead.error && !friendsRead.data };
  return friendId ? (
    <WithFriendLifts friendId={friendId} gate={gate} refreshToken={props.refreshToken}>
      {(theirs, reading) => <TargetCard {...body} friendId={friendId} theirs={theirs} reading={reading} />}
    </WithFriendLifts>
  ) : (
    <TargetCard {...body} friendId={null} theirs={null} reading={false} />
  );
}

function WithFriendLifts({
  friendId,
  gate,
  refreshToken,
  children,
}: {
  friendId: string;
  gate: TrialGate;
  refreshToken: number;
  children: (lifts: FriendLifts, reading: boolean) => React.ReactNode;
}) {
  const theirs = useTrialResource(friendLiftsSpec(friendId), gate, { dropOnLeave: true });
  useRefreshOn(refreshToken, theirs.refresh);
  // A number from a read that has since failed is not shown as their current best (#4794): the card says
  // it could not be read until a read succeeds. While the first read runs, it says so.
  const failed = theirs.notFound || theirs.error !== null;
  const lifts = failed ? null : (theirs.data?.lifts ?? null);
  return <>{children(lifts, !failed && !theirs.data && theirs.loading)}</>;
}

function TargetCard({
  lift,
  label,
  best,
  target,
  unit,
  today,
  onSet,
  onClear,
  friends,
  friendsFailed,
  editing,
  setEditing,
  friendId,
  theirs,
  reading,
}: Props & {
  friends: ReturnType<typeof acceptedFriends>;
  friendsFailed: boolean;
  editing: boolean;
  setEditing: (editing: boolean) => void;
  friendId: string | null;
  theirs: FriendLifts;
  reading: boolean;
}) {
  const { theme } = useTheme();
  const [draft, setDraft] = useState('');
  const [choosing, setChoosing] = useState(false);
  const row = targetRows(best ? [best] : [], target ? { [lift]: target } : {}, (l, t) =>
    t.friendId === friendId ? friendBestKg(l, theirs ?? undefined) : null,
  ).find((r) => r.lift === lift)!;
  const typed = targetKgFromInput(draft, unit);
  const line = progressLine(row, unit, today, reading);
  const caption = targetCaption(row, unit, reading);
  return (
    <Card>
      <Stack gap="xs" accessible accessibilityLabel={`Your target. ${line.label}${caption ? `. ${caption}` : ''}`}>
        <AppText variant="heading">Your target</AppText>
        <AppText style={{ fontVariant: ['tabular-nums'] }}>{line.text}</AppText>
        {caption ? (
          <AppText variant="caption" tone="muted" style={{ fontVariant: ['tabular-nums'] }}>
            {caption}
          </AppText>
        ) : null}
      </Stack>
      <AppButton
        title={editing ? 'Done' : target ? `Change ${label} target` : `Set a ${label} target`}
        variant="surface"
        accessibilityState={{ expanded: editing }}
        onPress={() => {
          setEditing(!editing);
          setChoosing(false);
        }}
      />
      {editing ? (
        <Stack gap="sm">
          {target ? (
            <AppButton
              title={row.status === 'reached' ? `Clear ${label} target, reached` : `Clear ${label} target`}
              variant="surface"
              onPress={onClear}
            />
          ) : null}
          <TextField
            label={`${label} target (${unit})`}
            value={draft}
            onChangeText={setDraft}
            keyboardType="decimal-pad"
            placeholder="Estimated one-rep max"
          />
          {draft.trim() !== '' && typed === null ? <AppText tone="muted">Enter a weight above 0 and up to 1000.</AppText> : null}
          <AppButton
            title={`Set ${label} target`}
            variant="surface"
            disabled={typed === null}
            onPress={() => {
              if (typed === null) return;
              onSet({ kind: 'weight', kg: typed });
              setDraft('');
            }}
          />
          {friendsFailed ? <AppText tone="muted">Your friends could not be read, so there is no one to match.</AppText> : null}
          {friends.length > 0 ? (
            <>
              <AppButton
                title={choosing ? 'Hide friends' : `Match a friend’s ${label.toLowerCase()}`}
                variant="surface"
                onPress={() => setChoosing(!choosing)}
              />
              {choosing ? (
                <Stack gap="sm" style={{ paddingTop: theme.spacing.xs }}>
                  {friends.map((friend) => (
                    <AppButton
                      key={friend.id}
                      title={friend.name}
                      variant="surface"
                      accessibilityLabel={`Match ${friend.name}’s ${label.toLowerCase()}`}
                      onPress={() => {
                        onSet({ kind: 'friend', friendId: friend.id, friendName: friend.name.slice(0, 80) });
                        setChoosing(false);
                      }}
                    />
                  ))}
                </Stack>
              ) : null}
            </>
          ) : null}
          <AppText variant="caption" tone="muted">{TARGETS_NOTE}</AppText>
          <AppText variant="caption" tone="muted">{TARGETS_LOCAL_NOTE}</AppText>
        </Stack>
      ) : null}
    </Card>
  );
}
