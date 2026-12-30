import { failureLine } from '../../../core/sync/clock';
import { formatCount, formatLifetimeDistance, formatLifetimeVolume, formatXp } from '@trainingai/shared/format/number';
import { plural } from '@trainingai/shared/format/plural';
import { levelProgress } from '@trainingai/shared/achievement-display';
import { useState } from 'react';
import { View } from 'react-native';
import { z } from 'zod';
import {
  AppText,
  Avatar,
  Badge,
  Card,
  Grid,
  Icon,
  ListRow,
  PageLayout,
  ProgressBar,
  Sheet,
  StableContent,
  Stack,
  StatusIndicator,
  StateCard,
  AppButton,
} from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { useDropOnLeave } from '../../workouts/data/useDropOnLeave';
import { friendProfileSpec, friendsSpec, titleLabel, achievementSchema } from '../data/models';
import { achievementSheetFigures } from '../data/achievement-sheet';
import { useTrialSurfaceGate } from '../../trials/data/useTrials';
import { friendshipWith, mealsRowPending } from '../data/friend-meals';
import { useFriendMeals } from '../data/useFriendMeals';
import { FriendWeekCard } from '../components/FriendWeekCard';
import { ProgramLinkRows } from '../components/ProgramLinkRows';
export function FriendProfileScreen({
  userId,
  onBack,
  openMeals,
  openCompare,
  openSend,
}: {
  userId: string;
  onBack: () => void;
  openMeals: () => void;
  openCompare: () => void;
  openSend: () => void;
}) {
  const valid = z.uuid().safeParse(userId);
  return valid.success ? (
    <Profile userId={valid.data} onBack={onBack} openMeals={openMeals} openCompare={openCompare} openSend={openSend} />
  ) : (
    <PageLayout title="Profile" onBack={onBack}>
      <StateCard title="Profile unavailable" message="This profile address is invalid." />
    </PageLayout>
  );
}
function Profile({
  userId,
  onBack,
  openMeals,
  openCompare,
  openSend,
}: {
  userId: string;
  onBack: () => void;
  openMeals: () => void;
  openCompare: () => void;
  openSend: () => void;
}) {
  const profileSpec = friendProfileSpec(userId);
  const state = useWorkoutResource(profileSpec),
    profile = state.data,
    { theme } = useTheme();
  // Never saved, so leaving drops the copy held in memory: the next visit never paints the last one first (#4884).
  useDropOnLeave(profileSpec);
  // #2218: the Meals row is there only when the server lets this friend's library be read, so a
  // friend who has not shared looks as they always did.
  const friends = useWorkoutResource(friendsSpec);
  const friendship = friendshipWith(friends.data?.friendships, userId);
  const library = useFriendMeals(friendship?.id ?? null);
  const savedMeals = library.meals?.length ?? 0;
  const mealsPending = mealsRowPending({
    friendsLoaded: friends.data !== null,
    friendsFailed: !!friends.error,
    hasFriendship: !!friendship,
    library,
  });
  const compareOn = useTrialSurfaceGate('compare-friend') === 'on';
  const [selected, setSelected] = useState<z.infer<typeof achievementSchema> | null>(null);
  const xpProgress = profile
    ? levelProgress(profile.xp, profile.currentLevelXp, profile.nextLevelXp)
    : 0;
  const trophies =
    profile?.achievements.filter(
      (row) => profile.trophyCase.includes(row.id) && row.unlocked,
    ) ?? [];
  const unlocked = profile?.achievements.filter((row) => row.unlocked) ?? [];
  return (
    <PageLayout
      title="Profile"
      onBack={onBack}
      scroll
      actions={
        <StatusIndicator
          label="Friend profile"
          error={state.error}
          busy={state.refreshing}
          onRetry={state.refresh}
        />
      }
    >
      <StableContent minHeight={600} loading={!profile && state.loading}>
        {!profile ? (
          <StateCard
            title="Profile unavailable"
            message={
              state.error?.includes('account')
                ? 'This profile is visible to accepted friends only.'
                : failureLine(state.error, 'Could not load this profile. Check your connection and retry.')
            }
            action="Retry"
            onAction={state.refresh}
          />
        ) : (
          <>
            <Stack align="center" gap="sm">
              <Avatar
                name={profile.displayName ?? profile.name ?? '?'}
                uri={profile.avatar}
                size={theme.sizes.scoreChip}
              />
              <AppText variant="hero">
                {profile.displayName ?? profile.name ?? 'Friend'}
              </AppText>
              {profile.equippedTitle && <Badge label={titleLabel(profile.equippedTitle)!} />}
              <AppText variant="micro" tone="muted">
                {profile.friendCode ?? ''}
              </AppText>
              <Card tone="brand">
                <AppText variant="label">
                  Level {profile.level} · {profile.levelLabel}
                </AppText>
                <AppText variant="micro" tone="muted">
                  {formatXp(profile.xp)} total
                </AppText>
              </Card>
            </Stack>
            <Stack gap="xs">
              <ProgressBar value={xpProgress} />
              <Stack direction="row" justify="space-between">
                <AppText variant="micro" tone="muted">
                  {formatXp(profile.xp)}
                </AppText>
                <AppText variant="micro" tone="muted">
                  {profile.nextLevelXp > profile.xp
                    ? `${formatCount(profile.nextLevelXp - profile.xp)} to next level`
                    : 'Max level'}
                </AppText>
              </Stack>
            </Stack>
            <FriendWeekCard userId={userId}>
              <Grid columns={profile.totalDistanceKm > 0 ? 4 : 3} gap="xs">
                {[
                  ['Sessions', formatCount(profile.lifetimeSessions)],
                  ['Volume', formatLifetimeVolume(profile.lifetimeVolumeKg)],
                  ['Best streak', plural(profile.bestStreak, 'day', 'days')],
                  ...(profile.totalDistanceKm > 0
                    ? [['Distance', formatLifetimeDistance(profile.totalDistanceKm)]]
                    : []),
                ].map(([label, value]) => (
                  <Card key={label}>
                    <AppText variant="heading" numberOfLines={1} adjustsFontSizeToFit>
                      {value}
                    </AppText>
                    <AppText variant="micro" tone="muted">
                      {label}
                    </AppText>
                  </Card>
                ))}
              </Grid>
            </FriendWeekCard>
            {mealsPending && (
              // Holds the Meals row's height until the answer is known, so nothing below it jumps.
              <View
                aria-hidden
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                pointerEvents="none"
                style={{ opacity: 0 }}
              >
                <Card padded={false}>
                  <ListRow
                    leading={<Icon name="nutrition" tone="brand" />}
                    title="Meals"
                    subtitle="0 saved meals you can copy"
                    trailing={<Icon name="forward" tone="muted" />}
                    divider={false}
                  />
                </Card>
              </View>
            )}
            {savedMeals > 0 && (
              <Card padded={false}>
                <ListRow
                  leading={<Icon name="nutrition" tone="brand" />}
                  title="Meals"
                  subtitle={`${plural(savedMeals, 'saved meal', 'saved meals')} you can copy`}
                  trailing={<Icon name="forward" tone="muted" />}
                  onPress={openMeals}
                  divider={false}
                />
              </Card>
            )}
            {friendship && (
              <ProgramLinkRows friendId={userId} name={profile.displayName ?? profile.name ?? 'Friend'} openSend={openSend} />
            )}
            <Card>
              <AppText variant="eyebrow" tone="muted">
                Trophy case
              </AppText>
              {trophies.length ? (
                <Grid columns={3} gap="sm">
                  {trophies.map((row) => (
                    <AppButton
                      key={row.id}
                      title={row.name}
                      variant="surface"
                      icon="award"
                      onPress={() => setSelected(row)}
                    />
                  ))}
                </Grid>
              ) : (
                <AppText variant="caption" tone="muted">
                  No trophies showcased yet.
                </AppText>
              )}
            </Card>
            {compareOn && (
              // The comparisons themselves are on Compare with a friend, which reads nothing until it is opened.
              <Card padded={false}>
                <ListRow
                  leading={<Icon name="users" tone="brand" />}
                  title="Compare with a friend"
                  subtitle="Lifts, achievements and days you both trained"
                  trailing={<Icon name="forward" tone="muted" />}
                  onPress={openCompare}
                  divider={false}
                />
              </Card>
            )}
            <Card>
              <AppText variant="heading">Unlocked achievements</AppText>
              {unlocked.length ? (
                <Grid columns={3} gap="sm">
                  {unlocked.map((row) => (
                    <AppButton
                      key={row.id}
                      title={row.name}
                      variant="surface"
                      icon="award"
                      onPress={() => setSelected(row)}
                    />
                  ))}
                </Grid>
              ) : (
                <AppText variant="caption" tone="muted">
                  No achievements unlocked yet.
                </AppText>
              )}
            </Card>
          </>
        )}
      </StableContent>
      <Sheet
        visible={selected !== null}
        title={selected?.name ?? 'Achievement'}
        onClose={() => setSelected(null)}
      >
        {selected && (
          <>
            <Icon name="award" tone="brand" />
            <AppText>{selected.description}</AppText>
            <AppText variant="caption">{achievementSheetFigures(selected).line}</AppText>
            <ProgressBar value={achievementSheetFigures(selected).fill} />
            <AppText variant="label">+{selected.xpReward} XP</AppText>
          </>
        )}
      </Sheet>
    </PageLayout>
  );
}
