import { deviceHealthName } from '../../../integrations/device-health/platform';
import { FriendsPanel } from '../../social/components/FriendsPanel';
import { FriendCode } from '../../social/components/FriendCode';
import { useState, memo } from 'react';
import { useMoreTab, type MoreTabRequest } from '../../../app/navigation/more-tab';
import { View } from 'react-native';
import {
  AppButton,
  AppText,
  AttentionDot,
  Card,
  ExpandableCard,
  FeatureRow,
  Grid,
  Icon,
  ListRow,
  MetricTile,
  PageLayout,
  Section,
  SegmentedControl,
  Stack,
  StatusIndicator,
  TabPanel,
} from '../../../shared/ui';
import { useAdminPending } from '../../home/data/admin-pending';
import { adminPendingSubtitle } from '../../home/data/admin-pending-counts';
import { useAccountContext } from '../../account/AccountProvider';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { programWeekSpec } from '../../workouts/data/models';
import { profileSpec, goalsSpec, metricValue } from '../../health/data/models';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { ProfilePhoto } from '../components/ProfilePhoto';
import { ProfileStats } from '../components/ProfileStats';
import { FeedbackSheet } from '../components/FeedbackSheet';
import { DeleteAccountSheet } from '../components/DeleteAccountSheet';
import { SignOutSheet } from '../components/SignOutSheet';
import { memberSinceLabel, moreCopy, targetWeightValue } from '../data/profile';
import { useRewards } from '../../rewards/data/useRewards';
import { WaitingCard } from '../../social/components/WaitingCard';
import { useWaiting } from '../../social/data/useWaiting';
import { friendsTab } from '../../social/data/waiting';
import { useUnseenReactions } from '../../trials/data/useFriendReactions';
import { useTrialSurfaceGate, useTrials } from '../../trials/data/useTrials';
import { usePreloadTrialsHub } from '../../trials/data/useTrialsHub';
import { moreTrialsLine, sameOnCount } from '../../trials/data/hub-list';
import { LevelHeader } from '../../rewards/components/LevelHeader';
import { AchievementsSection } from '../../rewards/components/AchievementsSection';
import { TrophyCase } from '../../rewards/components/TrophyCase';
import { TitleButton } from '../../rewards/components/TitleButton';
import { SeasonBadges } from '../../rewards/components/SeasonBadges';
import { seasonsSpec } from '../../rewards/data/models';
function MoreScreenImpl({
  openSettings,
  openAccount,
  openPrograms,
  openClinical,
  openGoals,
  openProfile,
  openAppleHealth,
  openData,
  openDevices,
  openAbout,
  openAdmin,
  openYear,
  openCollection,
  openWhoSeesWhat,
  openTrials,
  openFriendProfile,
  tabRequest = null,
}: {
  openSettings: () => void;
  openAccount: () => void;
  openPrograms: () => void;
  openClinical: () => void;
  openGoals: () => void;
  openProfile: () => void;
  openAppleHealth: () => void;
  openData: () => void;
  openDevices: () => void;
  openAbout: () => void;
  openAdmin: () => void;
  openYear: () => void;
  openCollection: () => void;
  openWhoSeesWhat: () => void;
  openTrials: () => void;
  openFriendProfile: (id: string) => void;
  /** Asks More to show a view; with none, it opens on Profile as it always did. */
  tabRequest?: MoreTabRequest;
}) {
  const account = useAccountContext(),
    { theme } = useTheme(),
    { timezone } = useWorkoutContext();
  const [tab, setTab] = useMoreTab(tabRequest);
  const [modal, setModal] = useState<'feedback' | 'delete' | 'signout' | null>(null);
  const profile = useWorkoutResource(profileSpec),
    goals = useWorkoutResource(goalsSpec),
    history = useRewards(),
    seasons = useWorkoutResource(seasonsSpec);
  const user = profile.data?.user;
  const adminPending = useAdminPending();
  // The Friends entry counts what is waiting, else new cheers (#4680), which are read only while that Trial is on.
  const unseen = useUnseenReactions(useTrialSurfaceGate('cheers'));
  const waiting = useWaiting(tab === 'friends');
  const waitingError = tab === 'friends' ? waiting.error : null;
  const friendsEntry = friendsTab(waiting.items.length, unseen);
  // The Trials row counts the switches that are on (#4925); a note typed in a Trial does not re-draw More.
  const trials = useTrials(sameOnCount).state;
  usePreloadTrialsHub();
  const name =
    typeof user?.displayName === 'string'
      ? user.displayName
      : (user?.name ?? account.state.profile?.name ?? 'Your profile');
  const lifetime = history.data?.lifetimeStats;
  const memberSince = memberSinceLabel(user?.createdAt, timezone);
  const program = useWorkoutResource(programWeekSpec);
  return (
    <PageLayout
      title="More"
      subtitle="Profile, achievements & settings"
      actions={
        <StatusIndicator
          label="Profile"
          busy={profile.loading || history.loading || seasons.loading}
          error={profile.error ?? history.error ?? seasons.error ?? waitingError}
          onRetry={() => {
            if (waitingError) waiting.pull();
            profile.refresh();
            history.refresh();
            seasons.refresh();
            goals.refresh();
          }}
        />
      }
    >
      <Stack style={{ paddingHorizontal: theme.spacing.lg }}>
        <SegmentedControl
          label="More views"
          value={tab}
          options={[
            { value: 'profile', label: 'Profile' },
            {
              value: 'friends',
              label: friendsEntry.label,
              accessibilityLabel: friendsEntry.spoken,
            },
          ]}
          onChange={setTab}
          appearance="tabs"
          size="xs"
        />
      </Stack>
      <TabPanel refreshing={waiting.pulling} onRefresh={tab === 'friends' ? waiting.pull : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {tab === 'friends' ? (
            <>
              <WaitingCard items={waiting.items} resources={waiting.resources} incomplete={!!waiting.error} />
              <FriendsPanel openProfile={openFriendProfile} openAccount={openAccount} openWhoSeesWhat={openWhoSeesWhat} />
            </>
          ) : (
            <>
              <Stack
                align="center"
                gap="md"
                style={{ paddingTop: theme.spacing.lg, paddingBottom: theme.spacing.sm }}
              >
                <ProfilePhoto name={name} uri={user?.avatar} onSaved={profile.refresh} />
                <Stack align="center" gap="xs" style={{ width: '100%' }}>
                  <AppText variant="pageTitle" style={{ textAlign: 'center' }}>
                    {name}
                  </AppText>
                  <TitleButton
                    equipped={typeof user?.equippedTitle === 'string' ? user.equippedTitle : null}
                    unlockedIds={
                      history.data?.achievements.filter((row) => row.unlocked).map((row) => row.id) ?? []
                    }
                  />
                  <AppText
                    variant="caption"
                    tone="muted"
                    selectable
                    style={{ textAlign: 'center' }}
                  >
                    {account.state.profile?.email ?? 'Sign in to connect your account'}
                  </AppText>
                </Stack>
                <FriendCode
                  code={typeof user?.friendCode === 'string' ? user.friendCode : null}
                />
                <LevelHeader rewards={history.data} failed={!!history.error} />
              </Stack>
              <ProfileStats
                lifetime={lifetime}
                program={program.data}
                memberSince={memberSince}
              />
              {history.data && <TrophyCase achievements={history.data.achievements} />}
              <AchievementsSection rewards={history.data} loading={history.loading} />
              <Card padded={false}>
                <ListRow
                  title={moreCopy.year.title}
                  density="snug"
                  leading={<Icon name="coach" tone="muted" size={theme.sizes.iconCompact} />}
                  trailing={
                    <AppText variant="caption" tone="muted">
                      {moreCopy.year.action}
                    </AppText>
                  }
                  onPress={openYear}
                  divider={false}
                />
              </Card>
              <SeasonBadges seasons={seasons.data?.seasons ?? []} />
              <ExpandableCard
                title={moreCopy.goals.title}
                icon="target"
                subtitle={moreCopy.goals.subtitle}
              >
                <Grid columns={2}>
                  {[
                    ['Target weight', goals.data?.targetWeightKg, 'kg'],
                    ['Target body fat', goals.data?.targetBfPct, '%'],
                    ['Steps', goals.data?.stepsGoal, ''],
                    ['Sleep', goals.data?.sleepGoalHours, 'h'],
                    ['Water', goals.data?.waterGoalMl, 'ml'],
                  ].map(([label, value, unit]) => (
                    <MetricTile
                      key={String(label)}
                      label={String(label)}
                      value={
                        label === 'Target weight'
                          ? targetWeightValue(typeof value === 'number' ? value : null)
                          : metricValue(typeof value === 'number' ? value : null)
                      }
                      unit={String(unit)}
                    />
                  ))}
                </Grid>
                <AppButton title="Edit goals" variant="ghost" onPress={openGoals} />
              </ExpandableCard>
              <Section title="Your setup">
                <ListRow
                  density="snug"
                  divider={false}
                  title="Profile details"
                  leading={<Icon name="userRound" tone="muted" size={theme.sizes.iconCompact} />}
                  onPress={openProfile}
                />
                <ListRow
                  density="snug"
                  divider={false}
                  title="Sessions, progression & schedule"
                  leading={<Icon name="workout" tone="muted" size={theme.sizes.iconCompact} />}
                  onPress={openPrograms}
                />
                <ListRow
                  density="snug"
                  divider={false}
                  title="DEXA & RMR results"
                  leading={<Icon name="scan" tone="muted" size={theme.sizes.iconCompact} />}
                  onPress={openClinical}
                />
                <ListRow
                  density="snug"
                  divider={false}
                  title={deviceHealthName}
                  leading={<Icon name="health" tone="muted" size={theme.sizes.iconCompact} />}
                  onPress={openAppleHealth}
                />
                <ListRow
                  density="snug"
                  divider={false}
                  title="Devices & connections"
                  subtitle="Oura account, heart-rate strap"
                  leading={<Icon name="bluetooth" tone="muted" size={theme.sizes.iconCompact} />}
                  onPress={openDevices}
                />
                <ListRow
                  density="snug"
                  title="Collection"
                  leading={<Icon name="cat" tone="muted" size={theme.sizes.iconCompact} />}
                  onPress={openCollection}
                  divider={false}
                />
                <ListRow
                  density="snug"
                  divider={false}
                  title="Trials"
                  subtitle={moreTrialsLine(trials)}
                  subtitleColor={theme.colors.brandText}
                  leading={<Icon name="rocket" tone="muted" size={theme.sizes.iconCompact} />}
                  onPress={openTrials}
                />
              </Section>
              <Section title="App">
                <ListRow
                  density="snug"
                  divider={false}
                  title="Notifications, appearance & home layout"
                  leading={<Icon name="settings" tone="muted" size={theme.sizes.iconCompact} />}
                  onPress={openSettings}
                />
                <ListRow
                  density="snug"
                  divider={false}
                  title="Data & Sync"
                  leading={<Icon name="cloudDownload" tone="muted" size={theme.sizes.iconCompact} />}
                  onPress={openData}
                />
                <ListRow
                  density="snug"
                  title="About TrainingAi"
                  leading={<Icon name="info" tone="muted" size={theme.sizes.iconCompact} />}
                  onPress={openAbout}
                  divider={false}
                />
                {user?.isAdmin === true && (
                  <View>
                    <FeatureRow
                      density="snug"
                      title="Admin Console"
                      subtitle={adminPendingSubtitle(adminPending.signups, adminPending.feedback)}
                      onPress={openAdmin}
                      leading={<Icon name="shieldPlain" tone="muted" size={theme.sizes.iconCompact} />}
                      divider={false}
                    />
                    {adminPending.total > 0 && (
                      // A zero-width anchor over the row's icon corner; the dot hangs left of it.
                      <View
                        pointerEvents="none"
                        style={{ position: 'absolute', top: theme.spacing.sm, left: theme.spacing.xxxl }}
                      >
                        <AttentionDot count={adminPending.total} />
                      </View>
                    )}
                  </View>
                )}
              </Section>
              {/* The current app's direct actions (#2902). */}
              <Stack gap="sm">
                <AppButton
                  title={moreCopy.actions.report}
                  icon="report"
                  variant="ghost"
                  onPress={() => setModal('feedback')}
                />
                <AppButton
                  title={moreCopy.actions.edit}
                  icon="settings"
                  variant="surface"
                  style={{ alignSelf: 'flex-start' }}
                  onPress={openProfile}
                />
                {account.state.hasSession && (
                  <AppButton
                    title={moreCopy.actions.signOut}
                    icon="signOut"
                    variant="danger"
                    onPress={() => setModal('signout')}
                  />
                )}
              </Stack>
              <Section title="Account">
                <ListRow
                  density="compact"
                  title="Account & sign-in settings"
                  leading={<Icon name="users" />}
                  onPress={openAccount}
                />
                <ListRow
                  density="compact"
                  title="Delete account"
                  titleTone="danger"
                  leading={<Icon name="delete" tone="danger" />}
                  disabled={!account.dataReader}
                  onPress={() => setModal('delete')}
                  divider={false}
                />
              </Section>
            </>
          )}
        </Stack>
      </TabPanel>
      {modal === 'feedback' && <FeedbackSheet onClose={() => setModal(null)} />}
      {modal === 'delete' && <DeleteAccountSheet onClose={() => setModal(null)} />}
      {modal === 'signout' && <SignOutSheet onClose={() => setModal(null)} />}
    </PageLayout>
  );
}
/** The shell hands it identical props on most renders, so it skips them (#4708). */
export const MoreScreen = memo(MoreScreenImpl);
