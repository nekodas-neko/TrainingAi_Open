import { AppText, Avatar, Card, ChipPicker, Icon, Skeleton, Stack, StateCard, TouchSurface } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { feedSpec } from '../../social/data/models';
import { OPENS_PROFILE_HINT, filterWall, prWallRows, wallEmpty, wallExercises, wallRowSpoken } from '../data/pr-wall';
import { useTrialResource } from '../data/useTrialResource';
import { InlineRetry } from './InlineRetry';
import { ReadFailedCard } from './ReadFailedCard';
import { useRefreshOn, useReportRefreshing } from './useRefreshOn';

/** Friends' recent personal records, narrowed to one exercise. Reads `/api/friends/feed`, as Community does. */
export function RecordsTab({
  openProfile,
  refreshToken,
  onRefreshing,
  exercise,
  onExercise,
}: {
  openProfile: (id: string) => void;
  refreshToken: number;
  onRefreshing: (refreshing: boolean) => void;
  /** The filter, held by the screen so it is still there after a look at another tab. */
  exercise: string | null;
  onExercise: (exercise: string | null) => void;
}) {
  const { theme } = useTheme();
  const feed = useTrialResource(feedSpec, 'on');
  useRefreshOn(refreshToken, feed.refresh);
  useReportRefreshing(feed.refreshing, onRefreshing);
  if (!feed.data) {
    return feed.error ? (
      <ReadFailedCard failure={feed.error} title="Couldn’t load your friends’ records" loading={feed.refreshing} onRetry={feed.refresh} />
    ) : (
      <Card>
        <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
      </Card>
    );
  }
  const events = feed.data.events;
  const all = prWallRows(events, feed.data.users);
  const options = wallExercises(all);
  // A filter for an exercise that has left the feed is no filter.
  const chosen = exercise !== null && options.includes(exercise) ? exercise : null;
  const rows = filterWall(all, chosen);
  const empty = wallEmpty(events, all);
  return (
    <>
      {feed.error ? <InlineRetry failure={feed.error} message="Couldn’t update. This is the last copy." onRetry={feed.refresh} what="your friends’ records" /> : null}
      {empty ? (
        <StateCard title={empty.title} message={empty.message} />
      ) : (
        <>
              <ChipPicker
                label="Exercise"
                value={chosen}
                options={options.map((name) => ({ label: name, value: name }))}
                onChange={onExercise}
                horizontal
                clearable
              />
              <Card padded={false}>
                {rows.map((row, index) => (
                  <TouchSurface
                    key={row.key}
                    accessibilityRole="button"
                    accessibilityLabel={wallRowSpoken(row)}
                    accessibilityHint={OPENS_PROFILE_HINT}
                    onPress={() => openProfile(row.userId)}
                  >
                    <Stack
                      direction="row"
                      align="flex-start"
                      style={{
                        padding: theme.spacing.md,
                        borderBottomWidth: index === rows.length - 1 ? 0 : 1,
                        borderBottomColor: theme.colors.border,
                      }}
                    >
                      <Avatar name={row.name} uri={row.avatar} size={theme.sizes.touchTarget} />
                      <Stack style={{ flex: 1 }} gap="xs">
                        <AppText variant="label">{row.name}</AppText>
                        <Stack direction="row" align="center">
                          <Icon name="upper" color={theme.friends.purple} />
                          <AppText variant="caption" style={{ flex: 1 }}>
                            {row.exercise}
                            {row.load ? ` — ${row.load}` : ''}
                          </AppText>
                        </Stack>
                        <AppText variant="micro" tone="muted">
                          {row.when}
                        </AppText>
                      </Stack>
                    </Stack>
                  </TouchSurface>
                ))}
              </Card>
        </>
      )}
    </>
  );
}
