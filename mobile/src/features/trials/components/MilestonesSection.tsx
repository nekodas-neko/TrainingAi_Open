import { useEffect } from 'react';
import { AppText, Card, Stack } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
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
  type BoardEntry,
  type Seen,
} from '../data/milestones';
import { useTrialStored } from '../data/useTrialStored';
import { SaveFailedNote } from './SaveFailedNote';
import { StoredFailedCard } from './StoredFailedCard';

/**
 * The next round number of lifetime workouts or weight lifted for you and each friend, from the leaderboard the
 * screen read. The totals it last saw are kept on this phone so a milestone passed since shows for 7 days.
 * With no friends nothing is drawn (`hidden`), but the totals are still kept: that is what drops a removed friend's.
 */
export function MilestonesSection({ entries, today, stale, hidden }: { entries: readonly BoardEntry[]; today: string; stale: boolean; hidden: boolean }) {
  const { theme } = useTheme();
  const seen = useTrialStored<Seen>(MILESTONES_SEEN_KEY, readSeen, saveSeen, emptySeen);
  // Remember what this read showed, once the earlier totals are read; never from a read that has failed since.
  useEffect(() => {
    if (!seen.loaded || stale) return;
    const next = advanceSeen(seen.value, entries, today);
    if (!sameSeen(next, seen.value)) seen.change(next);
    // `seen.change` is stable for the account; `seen.value` is what is compared.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries, seen.loaded, seen.value, stale, today]);
  if (seen.failed) return <StoredFailedCard onRetry={seen.retry} onStartAgain={seen.startAgain} />;
  if (hidden) return seen.saveFailed ? <SaveFailedNote /> : null;
  const rows = milestoneRows(entries);
  const passed = seen.loaded ? passedLines(seen.value, entries, today) : [];
  return (
    <Stack gap="sm">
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
      <AppText variant="eyebrow" tone="muted">
        Close to a round number
      </AppText>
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
      {seen.saveFailed ? <SaveFailedNote /> : null}
    </Stack>
  );
}
