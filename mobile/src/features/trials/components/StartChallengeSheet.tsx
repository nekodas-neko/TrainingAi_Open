import { useEffect, useRef, useState } from 'react';
import { AppButton, AppText, Avatar, Icon, ListRow, NumericStepper, SegmentedControl, Sheet, Stack } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { CHALLENGE_MAX_MEMBERS, type ChallengeMetric, type ChallengeMode } from '@trainingai/shared/validation/friend-challenges';
import type { acceptedFriends } from '../data/friend-compare';
import {
  METRIC_LABEL,
  MODE_LABEL,
  TEAM_METRIC_SENTENCE,
  TEAM_TOTAL_VISIBILITY_NOTE,
  TEAM_TARGET_MAX,
  TEAM_TARGET_START,
  TEAM_TARGET_STEP,
  TEAM_WEEK_MAX_INVITEES,
  metricSentence,
} from '../data/friend-challenges';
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
  writes: held,
}: {
  visible: boolean;
  onClose: () => void;
  friends: readonly Friend[];
  /** The friend whose row was tapped. */
  startWith: string | null;
  onStarted?: () => void;
  /** The screen's own writes, for a sheet it unmounts: a send in flight stays guarded when the sheet is opened again. */
  writes?: ReturnType<typeof useChallengeWrites>;
}) {
  const { theme } = useTheme();
  const own = useChallengeWrites();
  const writes = held ?? own;
  // Which opening this is, so a send that lands late does not close a newer one.
  const opening = useRef(0);
  const [mode, setMode] = useState<ChallengeMode>('compete');
  const [metric, setMetric] = useState<ChallengeMetric>('sessions');
  const [target, setTarget] = useState(String(TEAM_TARGET_START.sessions));
  const [picked, setPicked] = useState<string[]>([]);
  useEffect(() => {
    if (visible) {
      setPicked(startWith ? [startWith] : []);
      setMode('compete');
      setMetric('sessions');
      setTarget(String(TEAM_TARGET_START.sessions));
      writes.clearProblem();
    }
    return () => {
      opening.current += 1;
    };
    // Opening on another friend starts a fresh pick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, startWith]);
  const team = mode === 'team';
  const limit = team ? TEAM_WEEK_MAX_INVITEES : CHALLENGE_MAX_MEMBERS - 1;
  const limitText = `Up to ${limit} friends per ${team ? 'team week' : 'challenge'}`;
  const full = picked.length >= limit;
  const targetNumber = Math.round(Number(target.trim()));
  const targetOk = Number.isFinite(targetNumber) && targetNumber >= 1 && targetNumber <= TEAM_TARGET_MAX[metric];
  const toggle = (id: string) =>
    setPicked((now) => (now.includes(id) ? now.filter((other) => other !== id) : now.length >= limit ? now : [...now, id]));
  const changeMode = (next: ChallengeMode) => {
    setMode(next);
    // A team week holds fewer friends: keep the first ones picked.
    if (next === 'team') setPicked((now) => now.slice(0, TEAM_WEEK_MAX_INVITEES));
  };
  const changeMetric = (next: ChallengeMetric) => {
    setMetric(next);
    setTarget(String(TEAM_TARGET_START[next]));
  };
  const start = async () => {
    const from = opening.current;
    if (await writes.run('create', 'create', (actions) => actions.create(metric, picked, team ? { target: targetNumber } : undefined))) {
      onStarted?.();
      if (opening.current === from) onClose();
    }
  };
  return (
    <Sheet visible={visible} title="Start a challenge" onClose={onClose}>
      <Stack gap="md">
        <AppText variant="label">Compete or team?</AppText>
        <SegmentedControl
          label="Compete or team"
          value={mode}
          onChange={changeMode}
          options={[
            { value: 'compete', label: MODE_LABEL.compete },
            { value: 'team', label: MODE_LABEL.team },
          ]}
        />
        <AppText variant="label">Measure</AppText>
        <SegmentedControl
          label="Challenge measure"
          value={metric}
          onChange={changeMetric}
          options={[
            { value: 'sessions', label: METRIC_LABEL.sessions },
            { value: 'volume', label: METRIC_LABEL.volume },
          ]}
        />
        <AppText variant="caption" tone="muted">
          {team ? TEAM_METRIC_SENTENCE[metric] : metricSentence(metric)}. Seven days from today, counted from finished workouts.
        </AppText>
        {team && (
          <NumericStepper
            label={metric === 'sessions' ? 'Target (workouts)' : 'Target (kg)'}
            value={target}
            onChange={setTarget}
            step={TEAM_TARGET_STEP[metric]}
            min={1}
            max={TEAM_TARGET_MAX[metric]}
            disabled={writes.busyKey !== null}
          />
        )}
        {team && <AppText variant="caption" tone="muted">{TEAM_TOTAL_VISIBILITY_NOTE}</AppText>}
        <AppText variant="label">Friends ({picked.length} of {limit})</AppText>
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
          <AppText variant="finePrint" tone="danger" accessibilityRole="alert">
            {writes.problem.text}
          </AppText>
        )}
        <AppText variant="caption" tone="muted">
          {team
            ? 'Everyone’s training fills one bar. Nobody sees anyone’s own figure, only the group total, and training counts from the moment someone says yes. With two of you, each can work out the other’s total. They can say no, and it ends for anyone who stops being your friend.'
            : 'Everyone in it sees each other’s one figure for the seven days, nothing else. They can say no, and it ends for anyone who stops being your friend.'}
        </AppText>
        <AppButton
          title={team ? 'Start team week' : 'Start challenge'}
          disabled={picked.length === 0 || (team && !targetOk)}
          busy={writes.busyKey === 'create'}
          onPress={() => void start()}
        />
      </Stack>
    </Sheet>
  );
}
