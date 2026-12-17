import { useState, type ReactNode } from 'react';
import { SaveFailedNote } from '../components/SaveFailedNote';
import { StoredFailedCard } from '../components/StoredFailedCard';
import { todayInTz } from '@trainingai/shared/date-utils';
import { STRENGTH_LIFTS, STRENGTH_STANDARDS, type StrengthLift } from '@trainingai/shared/health/strength-standards';
import { AppButton, AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel, TextField } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { friendsSpec } from '../../social/data/models';
import { recordsSpec } from '../../workouts/data/models';
import { useWeightUnitsByName } from '../../workouts/logging/WorkoutJournalProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { TrialOff } from '../components/TrialOff';
import { acceptedFriends, friendLiftsSpec } from '../data/friend-compare';
import {
  LIFT_TARGETS_KEY,
  TARGETS_LOCAL_NOTE,
  TARGETS_NOTE,
  emptyTargets,
  friendBestKg,
  progressLine,
  readTargets,
  saveTargets,
  targetCaption,
  targetKgFromInput,
  targetRows,
  withTarget,
  withoutTarget,
  type Target,
  type TargetsState,
} from '../data/lift-targets';
import { liftBests, type LiftBest } from '../data/record-age';
import { trialView, type TrialGate } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { useDropUnreadOnLeave } from '../data/useDropUnread';
import { useTrialStored } from '../data/useTrialStored';

type Friend = ReturnType<typeof acceptedFriends>[number];

type FriendLifts = { exerciseName: string; estimated1rm: number }[] | null;

/**
 * Reads one friend's lifts, only while the Trial is on and only for a friend who is accepted (the card
 * mounts this for no one else); the answer is held in memory only. Nothing about the target is ever sent.
 */
function WithFriendLifts({ friendId, gate, children }: { friendId: string; gate: TrialGate; children: (lifts: FriendLifts, reading: boolean) => ReactNode }) {
  const spec = friendLiftsSpec(friendId);
  const theirs = useTrialResource(spec, gate);
  useDropUnreadOnLeave(spec);
  // A number from a read that has since failed is not shown as their current best (#4794): the card says
  // it could not be read until a read succeeds. While the first read runs, it says so.
  const failed = theirs.notFound || theirs.error !== null;
  const lifts = failed ? null : (theirs.data?.lifts ?? null);
  return <>{children(lifts, !failed && !theirs.data && theirs.loading)}</>;
}

/** One lift: its figures, and the ways to set or clear its target. */
function LiftTargetCard(props: CardProps) {
  const { target, friends, gate } = props;
  const friendId = target?.kind === 'friend' && friends.some((friend) => friend.id === target.friendId) ? target.friendId : null;
  return friendId ? (
    <WithFriendLifts friendId={friendId} gate={gate}>
      {(lifts, reading) => <LiftTargetBody {...props} friendId={friendId} theirs={lifts} reading={reading} />}
    </WithFriendLifts>
  ) : (
    <LiftTargetBody {...props} friendId={null} theirs={null} reading={false} />
  );
}

type CardProps = {
  lift: StrengthLift;
  best: LiftBest | null;
  target: Target | null;
  unit: 'kg' | 'lb';
  today: string;
  gate: TrialGate;
  friends: Friend[];
  onSet: (target: Target) => void;
  onClear: () => void;
};

function LiftTargetBody({
  lift,
  best,
  target,
  unit,
  today,
  friends,
  onSet,
  onClear,
  friendId,
  theirs,
  reading,
}: CardProps & { friendId: string | null; theirs: FriendLifts; reading: boolean }) {
  const { theme } = useTheme();
  const [draft, setDraft] = useState('');
  const [choosing, setChoosing] = useState(false);
  const [row] = targetRows(best ? [best] : [], target ? { [lift]: target } : {}, (l, t) =>
    t.friendId === friendId ? friendBestKg(l, theirs ?? undefined) : null,
  ).filter((r) => r.lift === lift);
  const typed = targetKgFromInput(draft, unit);
  const line = progressLine(row, unit, today, reading);
  const caption = targetCaption(row, unit, reading);
  return (
    <Card>
      <Stack gap="xs" accessible accessibilityLabel={`${line.label}${caption ? `. ${caption}` : ''}`}>
        <AppText variant="heading">{row.label}</AppText>
        <AppText style={{ fontVariant: ['tabular-nums'] }}>{line.text}</AppText>
        {caption ? (
          <AppText variant="caption" tone="muted" style={{ fontVariant: ['tabular-nums'] }}>
            {caption}
          </AppText>
        ) : null}
      </Stack>
      {row.target ? (
        <AppButton
          title={row.status === 'reached' ? `Clear ${row.label} target, reached` : `Clear ${row.label} target`}
          variant="surface"
          onPress={onClear}
        />
      ) : null}
      <TextField
        label={`${row.label} target (${unit})`}
        value={draft}
        onChangeText={setDraft}
        keyboardType="decimal-pad"
        placeholder="Estimated one-rep max"
      />
      {draft.trim() !== '' && typed === null ? <AppText tone="muted">Enter a weight above 0 and up to 1000.</AppText> : null}
      <AppButton
        title={`Set ${row.label} target`}
        variant="surface"
        disabled={typed === null}
        onPress={() => {
          if (typed === null) return;
          onSet({ kind: 'weight', kg: typed });
          setDraft('');
        }}
      />
      {friends.length > 0 ? (
        <>
          <AppButton
            title={choosing ? 'Hide friends' : `Match a friend’s ${row.label.toLowerCase()}`}
            variant="surface"
            onPress={() => setChoosing((value) => !value)}
          />
          {choosing ? (
            <Stack gap="sm" style={{ paddingTop: theme.spacing.xs }}>
              {friends.map((friend) => (
                <AppButton
                  key={friend.id}
                  title={friend.name}
                  variant="surface"
                  accessibilityLabel={`Match ${friend.name}’s ${row.label.toLowerCase()}`}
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
    </Card>
  );
}

/**
 * Trial: a target for each main lift (typed, or a friend's best) beside your best estimated one-rep max
 * now. Targets are kept on this phone under the account's key and survive switching the Trial off.
 */
export function LiftTargetsTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('lift-targets', today);
  const records = useTrialResource(recordsSpec, gate);
  const friends = useTrialResource(friendsSpec, gate);
  const stored = useTrialStored<TargetsState>(LIFT_TARGETS_KEY, readTargets, saveTargets, emptyTargets);
  const unitOfLift = useWeightUnitsByName();
  const bests = records.data ? liftBests(records.data.records, timezone) : [];
  const shown = trialView({ gate, hasData: !!records.data && stored.loaded, loading: records.loading || !stored.loaded, empty: false });
  const accepted = acceptedFriends(friends.data?.friendships);
  const refresh = () => {
    records.refresh();
    friends.refresh();
  };
  return (
    <PageLayout
      title="Lift targets"
      subtitle="Trial · main lifts"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Lift targets" busy={records.loading} error={records.data ? records.error : null} onRetry={refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={records.refreshing} onRefresh={gate === 'on' ? refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : stored.failed ? (
            <StoredFailedCard onRetry={stored.retry} onStartAgain={stored.startAgain} />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' ? (
            <StateCard
              error
              title="Couldn’t load your records"
              message="Check your connection and try again."
              action="Retry"
              loading={records.refreshing}
              onAction={records.refresh}
            />
          ) : (
            <>
              {STRENGTH_LIFTS.map((lift) => {
                const best = bests.find((b) => b.lift === lift) ?? null;
                return (
                  <LiftTargetCard
                    key={lift}
                    lift={lift}
                    best={best}
                    target={stored.value[lift] ?? null}
                    unit={unitOfLift(best?.exerciseName ?? STRENGTH_STANDARDS[lift].label)}
                    today={today}
                    gate={gate}
                    friends={accepted}
                    onSet={(target) => stored.change(withTarget(stored.value, lift, target))}
                    onClear={() => stored.change(withoutTarget(stored.value, lift))}
                  />
                );
              })}
              {stored.saveFailed ? <SaveFailedNote /> : null}
              <AppText variant="caption" tone="muted">{TARGETS_NOTE}</AppText>
              <AppText variant="caption" tone="muted">{TARGETS_LOCAL_NOTE}</AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
