import { useEffect } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { leaderboardSpec } from '../../social/data/models';
import {
  MILESTONES_SEEN_KEY,
  advanceSeen,
  emptySeen,
  milestoneLine,
  milestoneRows,
  milestoneSpoken,
  passedLines,
  readSeen,
  sameSeen,
  saveSeen,
  type Seen,
} from '../data/milestones';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { useTrialStored } from '../data/useTrialStored';
import { SaveFailedNote } from '../components/SaveFailedNote';
import { StoredFailedCard } from '../components/StoredFailedCard';
import { TrialOff } from '../components/TrialOff';

/**
 * Trial: the next round number of lifetime workouts or weight lifted for you and each friend. One read, the
 * friends leaderboard. The totals it last saw are kept on this phone so a milestone passed since shows for 7 days.
 */
export function FriendsMilestonesTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('friends-milestones', today);
  const board = useTrialResource(leaderboardSpec, gate);
  const seen = useTrialStored<Seen>(MILESTONES_SEEN_KEY, readSeen, saveSeen, emptySeen);
  const entries = board.data?.entries;
  const noFriends = !!entries && entries.every((entry) => entry.isSelf);
  // Remember what this read showed, once the earlier totals are read; never while the Trial is off.
  useEffect(() => {
    if (gate !== 'on' || !entries || !seen.loaded || board.error) return;
    const next = advanceSeen(seen.value, entries, today);
    if (!sameSeen(next, seen.value)) seen.change(next);
    // `seen.change` is stable for the account; `seen.value` is what is compared.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gate, entries, seen.loaded, seen.value, board.error, today]);
  const rows = entries ? milestoneRows(entries) : [];
  const passed = entries && seen.loaded ? passedLines(seen.value, entries, today) : [];
  const shown = trialView({ gate, hasData: !!entries, loading: board.loading, empty: noFriends });
  return (
    <PageLayout
      title="Friends’ milestones"
      subtitle="Trial · friends"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Friends’ milestones" busy={board.loading} error={entries ? board.error : null} onRetry={board.refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={board.refreshing} onRefresh={gate === 'on' ? board.refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : seen.failed ? (
            <StoredFailedCard onRetry={seen.retry} onStartAgain={seen.startAgain} />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' ? (
            <StateCard
              error
              title="Couldn’t load your friends’ totals"
              message="Check your connection and try again."
              action="Retry"
              loading={board.refreshing}
              onAction={board.refresh}
            />
          ) : shown === 'empty' ? (
            <StateCard title="No friends yet" message="Add friends and their next milestones will show here." />
          ) : (
            <>
              {passed.length > 0 && (
                <Card>
                  <AppText variant="eyebrow" tone="muted">
                    Passed in the last 7 days
                  </AppText>
                  {passed.map((line) => (
                    <AppText key={line.key} accessibilityLabel={line.text}>
                      {line.text}
                    </AppText>
                  ))}
                </Card>
              )}
              <Card padded={false}>
                {rows.map((row, index) => (
                  <Stack
                    key={row.userId}
                    gap="xs"
                    accessible
                    accessibilityLabel={milestoneSpoken(row)}
                    style={{
                      padding: theme.spacing.md,
                      minHeight: theme.sizes.touchTarget,
                      borderBottomWidth: index === rows.length - 1 ? 0 : 1,
                      borderBottomColor: theme.colors.border,
                    }}
                  >
                    <AppText style={{ fontVariant: ['tabular-nums'] }}>{milestoneLine(row)}</AppText>
                  </Stack>
                ))}
              </Card>
              <AppText variant="caption" tone="muted">
                Each person shows whichever of lifetime workouts or lifetime weight lifted is closer to its next round number. The list is ranked by how much of the stretch to that number is still left, so the person closest to theirs is first. These are the totals your friends already see on their leaderboard. A milestone shows as passed from the first time this phone sees the new total.
              </AppText>
            </>
          )}
          {gate === 'on' && seen.saveFailed ? <SaveFailedNote /> : null}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
