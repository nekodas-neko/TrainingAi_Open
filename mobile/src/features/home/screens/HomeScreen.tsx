import { useUndo } from '../../../shared/ui/undo/UndoProvider';
import { preserveHiddenOrder } from '../../../shared/ui/reorder';
import { useActivities } from '../../activities/data/ActivityProvider';
import { HomeSection, HiddenHomeSections } from '../components/HomeSection';
import { HomeHeader } from '../components/HomeHeader';
import { HomeEnergy } from '../components/HomeEnergy';
import { UnusualDayCard } from '../components/UnusualDayCard';
import { WeeklyCheckin } from '../components/WeeklyCheckin';
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { getScheduledSessionsPerWeek } from '@trainingai/shared/schedule-utils';
import type { Program } from '@trainingai/shared/types/program';
import {
  AppButton,
  AppText,
  Card,
  PageLayout,
  Stack,
  StateCard,
  TabPanel,
  SortableStack,
} from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useHome } from '../data/HomeProvider';
import { homeSections, sectionLabels } from '../data/models';
import { pullHome } from '../data/pull-refresh';
import { useTrainingDays } from '../data/useTrainingDays';
import { setAsideShown, storeHeaderMessages } from '../data/set-aside-seen';
import { useHealthData } from '../../health/data/HealthDataProvider';
import { readinessSpec, profileSpec } from '../../health/data/models';
import type { HealthDetail } from '../../health/screens/HealthDetailScreen';
import { MorningCheckinSheet } from '../../health/components/MorningCheckinSheet';
import { MetricLogSheet, type LogMetric } from '../../health/components/MetricLogSheet';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import {
  useWorkoutResource,
  useWorkoutResources,
} from '../../workouts/data/WorkoutDataProvider';
import { programSpec } from '../../workouts/data/models';
import { useJournalSelector } from '../../workouts/logging/WorkoutJournalProvider';
import type { SessionPreview } from '../../workouts/catalog';
import { useNutrition } from '../../nutrition/data/NutritionProvider';
import { HomeRecommendation } from '../components/HomeRecommendation';
import { HomeTrainingSummary, HomeWeekStrip } from '../components/HomeTrainingSummary';
import { HomeMetricTiles, HomeWidget } from '../components/HomeWidgets';
import { HomeTimeline } from '../components/HomeTimeline';
import { ExerciseReadinessSheet } from '../components/ExerciseReadinessSheet';
import { HomeLayoutSheet } from '../components/HomeLayoutSheet';
import { useAdminPending } from '../data/admin-pending';
import { profileDestination } from '../data/admin-pending-counts';
import { HomeBanners } from '../components/HomeBanners';
import { useAppleImport } from '../../health/HealthProvider';
import { CoachFab } from '../../coach/components/CoachFab';
import { logSeedReading } from '@trainingai/shared/health/activity-steps';

export type HomeNavigation = {
  openCoach: () => void;
  openHealthDetail: (detail: HealthDetail) => void;
  openHealthBody: () => void;
  openDay: (date: string) => void;
  openWeek: (week: string) => void;
  openNutrition: (review?: boolean, date?: string) => void;
  openSleep?: (date: string) => void;
  openSession: (id: string, fullOverride?: boolean) => void;
  openWorkout: (id: string) => void;
  openMore: () => void;
  openAccount: () => void;
  openAdmin: () => void;
  openPrograms: () => void;
  openStats: () => void;
  openCollection: () => void;
  openExplanation: (id: string) => void;
};

const noSessions: string[] = [];

export function HomeScreen(navigation: HomeNavigation) {
  const { theme } = useTheme();
  const home = useHome();
  const health = useHealthData();
  const apple = useAppleImport();
  const workout = useWorkoutContext();
  const { refreshIfStale } = workout;
  const journalController = useJournalSelector((_, controller) => controller);
  const activity = useActivities();
  const nutrition = useNutrition();
  const resources = useWorkoutResources();
  const readiness = useWorkoutResource(readinessSpec(health.today));
  const profile = useWorkoutResource(profileSpec);
  const programs = useWorkoutResource(programSpec);
  const { days, calendar, lastCalendar, streakData } = useTrainingDays(health.today);
  const [manual, setManual] = useState(false);
  const [editing, setEditing] = useState(false);
  const undo = useUndo();
  const [modal, setModal] = useState<'morning' | 'layout' | 'readiness' | null>(null);
  const [selectedSession, setSelectedSession] = useState<SessionPreview>();
  const [metric, setMetric] = useState<LogMetric | null>(null);
  useEffect(() => {
    void health.store?.refresh();
    refreshIfStale();
    for (const kind of ['logs', 'targets'] as const) {
      void nutrition.store?.refresh(kind, health.today);
    }
  }, [health.store, health.today, refreshIfStale, nutrition.store]);
  async function refresh() {
    if (manual) {
      return;
    }
    setManual(true);
    workout.refresh();
    try {
      await Promise.all([
        pullHome(resources),
        health.store?.refresh(true),
        health.appleSleep.refresh(true),
        home.store?.refresh('mood', health.today, true),
        home.store?.refresh('preferences', health.today, true),
        nutrition.store?.refresh('logs', health.today, true),
        nutrition.store?.refresh('targets', health.today, true),
        home.store?.sync(),
        nutrition.store?.sync(),
        journalController?.sync(),
      ]);
    } finally {
      setManual(false);
    }
  }
  const openReadiness = useCallback((session?: SessionPreview) => {
    setSelectedSession(session);
    setModal('readiness');
  }, []);
  // The same function every render, so the section components that take it can skip a render.
  const { openNutrition } = navigation;
  const openNutritionToday = useCallback(() => openNutrition(), [openNutrition]);
  const program = programs.data?.programs.find((p) => p.id === workout.catalog?.program?.id);
  const schedule = program?.schedule ?? null;
  const target = program ? getScheduledSessionsPerWeek(program as Program) : null;
  const scores = readiness.data;
  const pending =
    home.operations.length ||
    health.operations.length ||
    nutrition.waiting;
  const allPending = pending || apple.pending || activity.pending;
  const error =
    [
      ...storeHeaderMessages(home, health),
      health.bodyError,
      health.sleepError,
      health.appleSleep.error,
      apple.error,
      activity.error,
      readiness.error,
      calendar.error,
      lastCalendar.error,
    ]
      .filter(Boolean)
      .join('\n\n') || null;
  const loaded = !!calendar.data && !!lastCalendar.data;
  // The streak count waits for the long window (or its failure) so it never shows the two-month
  // number first; the dots, week strip and week count do not wait.
  const streakLoaded = loaded && (!!streakData.data || !!streakData.error);
  const sections = homeSections(home.preferences).filter(
    (key) => !home.preferences.homeHiddenSections?.includes(key),
  );
  const showHome = workout.signedIn && !health.denied && !home.denied;
  // The header lists each store's set-aside notice beside its errors, behind its status icon. The
  // notice is seen once the owner has opened those details and closed them, and only the store that
  // showed one is acknowledged. A timer on the icon used to clear it unread (#3669 item 7).
  const shown = setAsideShown(showHome, home, health);
  const acknowledgeSetAside = () => {
    if (shown.home) {
      home.store?.acknowledgeSetAside().catch(() => {});
    }
    if (shown.health) {
      health.store?.acknowledgeSetAside().catch(() => {});
    }
  };
  const { signups: adminSignups } = useAdminPending();
  return (
    <PageLayout
      landing
      title="Home"
      floatingAction={<CoachFab onPress={navigation.openCoach} />}
      hideHeader={showHome}
    >
      {!showHome ? (
        <View style={{ padding: theme.spacing.lg }}>
          <StateCard
            title="Connect your account"
            message="Sign in to see your training, health and nutrition together."
          />
          <AppButton title="Sign in" onPress={navigation.openAccount} />
        </View>
      ) : (
        <TabPanel refreshing={manual} onRefresh={() => void refresh()} trackScroll={editing}>
          <Stack
            style={{
              paddingHorizontal: theme.spacing.lg,
              // Clear the floating coach button, which otherwise sits over the last timeline row.
              paddingBottom: theme.sizes.touchTarget + theme.spacing.sm + theme.spacing.md,
            }}
            gap="md"
          >
            <HomeHeader
              today={health.today}
              timezone={health.timezone}
              user={profile.data?.user}
              avatar={profile.data?.user.avatar}
              error={error}
              pending={!!allPending}
              refreshing={manual || workout.refreshingManually}
              onRefresh={() => void refresh()}
              onLayout={() => setEditing((value) => !value)}
              editing={editing}
              onProfile={profileDestination(adminSignups) === 'admin' ? navigation.openAdmin : navigation.openMore}
              onDetailsSeen={acknowledgeSetAside}
              badge={adminSignups}
            />
            <UnusualDayCard />
            <HomeEnergy onOpen={navigation.openHealthDetail} />
            {scores?.illnessAdvisory && scores.illnessFlag === 'watch' && (
              <AppText variant="micro" tone="muted">
                {scores.illnessAdvisory}
              </AppText>
            )}
            {scores?.illnessAdvisory &&
              ['elevated', 'fever'].includes(scores.illnessFlag ?? '') && (
                <Card>
                  <AppText variant="label">
                    {scores.illnessFlag === 'fever' ? 'Fever' : 'Elevated'}
                    {(scores.illnessSuppression ?? 0) > 0
                      ? ` · readiness −${scores.illnessSuppression}`
                      : ''}
                  </AppText>
                  <AppText variant="caption" tone="muted">
                    {scores.illnessAdvisory}
                  </AppText>
                </Card>
              )}
            {editing && (
              <AppButton
                title="Widgets & score style"
                variant="surface"
                onPress={() => setModal('layout')}
              />
            )}
            <HomeBanners
              openMorning={() => setModal('morning')}
              openWeek={navigation.openWeek}
              openReview={() => navigation.openNutrition(true)}
            />
            <WeeklyCheckin />
            <SortableStack
              order={sections}
              enabled={editing}
              label={(key) => sectionLabels[key]}
              onChange={async (visible) => {
                const store = home.store;
                if (!store) return false;
                const previous = homeSections(store.getSnapshot().preferences);
                return undo.perform({
                  key: 'home-order',
                  showNotice: false,
                  label: 'Dashboard reordered',
                  apply: () =>
                    store.savePreferences({
                      homeSectionOrder: preserveHiddenOrder(previous, visible),
                    }),
                  revert: () => store.savePreferences({ homeSectionOrder: previous }),
                });
              }}
              renderItem={(key, handle) => (
                <HomeSection
                  key={key}
                  id={key}
                  editing={editing}
                  onEdit={() => setEditing(true)}
                  dragHandle={handle}
                >
                  {key === 'recommendation' ? (
                    <HomeRecommendation
                      key={key}
                      trained={days[health.today] ?? noSessions}
                      onReadiness={openReadiness}
                      onStart={navigation.openSession}
                      onResume={navigation.openWorkout}
                      openPrograms={navigation.openPrograms}
                      openExplanation={navigation.openExplanation}
                    />
                  ) : key === 'streak' ? (
                    <HomeTrainingSummary
                      key={key}
                      days={days}
                      today={health.today}
                      loaded={loaded}
                      streakLoaded={streakLoaded}
                      schedule={schedule}
                      target={target}
                      ai={workout.catalog?.program?.phaseMode === 'ai_dynamic'}
                      openStats={navigation.openStats}
                    />
                  ) : key === 'weekStrip' ? (
                    <HomeWeekStrip
                      key={key}
                      days={days}
                      today={health.today}
                      loaded={loaded}
                      hasProgram={!!workout.catalog?.program}
                      openDay={navigation.openDay}
                    />
                  ) : key === 'metricTiles' ? (
                    <HomeMetricTiles
                      key={key}
                      openBody={navigation.openHealthBody}
                      openNutrition={openNutritionToday}
                      log={setMetric}
                    />
                  ) : (
                    <HomeWidget
                      key={key}
                      id={key.replace(/^card_/, '')}
                      openBody={navigation.openHealthBody}
                      openNutrition={() => navigation.openNutrition()}
                      openDetail={navigation.openHealthDetail}
                      openReadiness={() =>
                        openReadiness(
                          workout.catalog?.program?.sessions.find(
                            (session) =>
                              session.id === workout.catalog?.recommendation.sessionId,
                          ),
                        )
                      }
                      openTraining={navigation.openStats}
                      openMorning={() => setModal('morning')}
                      openCollection={navigation.openCollection}
                    />
                  )}
                </HomeSection>
              )}
            />
            {editing && <HiddenHomeSections />}
            <HomeTimeline
              openDay={navigation.openDay}
              openNutrition={(date) => navigation.openNutrition(false, date)}
              openSleep={navigation.openSleep ?? (() => navigation.openHealthDetail('sleep'))}
            />
          </Stack>
        </TabPanel>
      )}
      {modal === 'morning' && (
        <MorningCheckinSheet
          onClose={() => {
            setModal(null);
            void home.store?.mark(`morning-prompt:${health.today}`).catch(() => {});
          }}
        />
      )}
      {modal === 'layout' && <HomeLayoutSheet onClose={() => setModal(null)} />}
      {modal === 'readiness' && (
        <ExerciseReadinessSheet onClose={() => setModal(null)} session={selectedSession} />
      )}
      {metric && (
        <MetricLogSheet
          field={metric}
          initial={metric === 'waterMl' ? null : (logSeedReading(metric, health.body?.today) as number | null)}
          onClose={() => setMetric(null)}
        />
      )}
    </PageLayout>
  );
}
