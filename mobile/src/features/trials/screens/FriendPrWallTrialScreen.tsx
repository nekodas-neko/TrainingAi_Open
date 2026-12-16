import { useState } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import {
  AppText,
  Avatar,
  Card,
  ChipPicker,
  Icon,
  PageLayout,
  Skeleton,
  Stack,
  StateCard,
  StatusIndicator,
  TabPanel,
  TouchSurface,
} from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { feedSpec } from '../../social/data/models';
import { OPENS_PROFILE_HINT, filterWall, prWallRows, wallEmpty, wallExercises, wallRowSpoken } from '../data/pr-wall';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { TrialOff } from '../components/TrialOff';

/** Trial: friends' recent personal records, narrowed to one exercise. Reads `/api/friends/feed`, as Community does. */
export function FriendPrWallTrialScreen({
  onBack,
  openProfile,
}: {
  onBack: () => void;
  openProfile: (id: string) => void;
}) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const gate = useTrialGate('friends-pr-wall', todayInTz(timezone));
  const feed = useTrialResource(feedSpec, gate);
  const [exercise, setExercise] = useState<string | null>(null);
  const events = feed.data?.events ?? [];
  const all = prWallRows(events, feed.data?.users ?? {});
  const options = wallExercises(all);
  // A filter for an exercise that has left the feed is no filter.
  const chosen = exercise !== null && options.includes(exercise) ? exercise : null;
  const rows = filterWall(all, chosen);
  const empty = wallEmpty(events, all);
  const shown = trialView({ gate, hasData: !!feed.data, loading: feed.loading, empty: !!empty });
  return (
    <PageLayout
      title="Friends’ PR wall"
      subtitle="Trial · recent records"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator
            label="Friends’ PR wall"
            busy={feed.loading}
            error={feed.data ? feed.error : null}
            onRetry={feed.refresh}
          />
        ) : undefined
      }
    >
      <TabPanel refreshing={feed.refreshing} onRefresh={gate === 'on' ? feed.refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' ? (
            <StateCard
              error
              title="Couldn’t load your friends’ records"
              message="Check your connection and try again."
              action="Retry"
              loading={feed.refreshing}
              onAction={feed.refresh}
            />
          ) : shown === 'empty' && empty ? (
            <StateCard title={empty.title} message={empty.message} />
          ) : (
            <>
              <ChipPicker
                label="Exercise"
                value={chosen}
                options={options.map((name) => ({ label: name, value: name }))}
                onChange={setExercise}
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
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
