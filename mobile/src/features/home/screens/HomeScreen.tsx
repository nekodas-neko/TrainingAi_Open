import { useUndo } from '../../../shared/ui/undo/UndoProvider';
import { preserveHiddenOrder } from '../../../shared/ui/reorder';
import { useActivitySelector } from '../../activities/data/ActivityProvider';
import { HomeSection, HiddenHomeSections } from '../components/HomeSection';
import { HomeHeader } from '../components/HomeHeader';
import { HomeEnergy } from '../components/HomeEnergy';
import { TimezoneCard } from '../components/TimezoneCard';
import { UnusualDayCard } from '../components/UnusualDayCard';
import { WeeklyCheckin } from '../components/WeeklyCheckin';
import { memo, useCallback, useEffect, useState } from 'react';
import { useStableCallbacks } from '../../../app/navigation/useStableCallbacks';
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
import { waitingCount as waitingChangeCount } from '../../../core/sync/set-aside';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useHome } from '../data/HomeProvider';
import { homeSections, sectionLabels } from '../data/models';
import { pullHome } from '../data/pull-refresh';
import { useTrainingDays } from '../data/useTrainingDays';
import { setAsideShown, storeHeaderMessages } from '../data/set-aside-seen';
import { useHealthClock, useHealthSelector } from '../../health/data/HealthDataProvider';
import { overlayBody } from '../../health/data/HealthStore';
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
import { useNutritionSelector, waitingChanges } from '../../nutrition/data/NutritionProvider';
import { HomeRecommendation } from '../components/HomeRecommendation';
import { NewBlockCard } from '../components/NewBlockCard';
import { newBlockPlace } from '../data/new-block';
import { HomeTrainingSummary, HomeWeekStrip } from '../components/HomeTrainingSummary';
import { HomeMetricTiles, HomeWidget } from '../components/HomeWidgets';
import { HomeTimeline } from '../components/HomeTimeline';
import { ExerciseReadinessSheet } from '../components/ExerciseReadinessSheet';
import { HomeLayoutSheet } from '../components/HomeLayoutSheet';
import { useAdminPending } from '../data/admin-pending';
import { profileDestination } from '../data/admin-pending-counts';
import { HomeBanners } from '../components/HomeBanners';
import { useAppleImportSelector, useAppleSleep } from '../../health/HealthProvider';
import { waitingCount } from '../../activities/data/sync-health';
import { CoachFab } from '../../coach/components/CoachFab';
import { logSeedReading } from '@trainingai/shared/health/activity-steps';
import { SignInCard } from '../../account/components/SignIn';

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
  openDevices: () => void;
  openData: () => void;
  openAdmin: () => void;
  openPrograms: () => void;
  openStats: () => void;
  openCollection: () => void;
  openExplanation: (id: string) => void;
};

const noSessions: string[] = [];

function HomeScreenImpl(navigation: HomeNavigation) {
  const { theme } = useTheme();
  const home = useHome();
  // One primitive per field the screen reads, so a publish in these stores that changes none of
  // them leaves Home alone (#4708).
  const { store: healthStore, today, timezone } = useHealthClock();
  const healthOps = useHealthSelector((state) => waitingChangeCount(state.operations));
  const healthDenied = useHealthSelector((state) => state.denied);
  const healthError = useHealthSelector((state) => state.error);
  const healthSetAside = useHealthSelector((state) => state.setAside);
  const bodyError = useHealthSelector((state) => state.bodyError);
  const sleepError = useHealthSelector((state) => state.sleepError);
  const appleSleep = useAppleSleep();
  const applePending = useAppleImportSelector((state) => state.pending);
  const appleError = useAppleImportSelector((state) => state.error);
  const workout = useWorkoutContext();
  const { refreshIfStale } = workout;
  const journalController = useJournalSelector((_, controller) => controller);
  const activityPending = useActivitySelector(waitingCount);
  const activityError = useActivitySelector((state) => state.error);
  const nutritionStore = useNutritionSelector((_, store) => store);
  const nutritionWaiting = useNutritionSelector(waitingChanges);
  const resources = useWorkoutResources();
  const readiness = useWorkoutResource(readinessSpec(today));
  const profile = useWorkoutResource(profileSpec);
  const programs = useWorkoutResource(programSpec);
  const { days, matched, calendar, lastCalendar, streakData } = useTrainingDays(today);
  const [manual, setManual] = useState(false);
  const [editing, setEditing] = useState(false);
  const undo = useUndo();
  const [modal, setModal] = useState<'morning' | 'layout' | 'readiness' | null>(null);
  const [selectedSession, setSelectedSession] = useState<SessionPreview>();
  const [metric, setMetric] = useState<LogMetric | null>(null);
  useEffect(() => {
    void healthStore?.refresh();
    refreshIfStale();
    for (const kind of ['logs', 'targets'] as const) {
      void nutritionStore?.refresh(kind, today);
    }
  }, [healthStore, today, refreshIfStale, nutritionStore]);
  async function refresh() {
    if (manual) {
      return;
    }
    setManual(true);
    workout.refresh();
    try {
      await Promise.all([
        pullHome(resources),
        healthStore?.refresh(true),
        appleSleep.refresh(true),
        home.store?.refresh('mood', today, true),
        home.store?.refresh('preferences', today, true),
        nutritionStore?.refresh('logs', today, true),
        nutritionStore?.refresh('targets', today, true),
        home.store?.sync(),
        nutritionStore?.sync(),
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
  const startEditing = useCallback(() => setEditing(true), []);
  const openMorning = useCallback(() => setModal('morning'), []);
  const recommendedSession = workout.catalog?.program?.sessions.find(
    (session) => session.id === workout.catalog?.recommendation.sessionId,
  );
  const openRecommendedReadiness = useCallback(
    () => openReadiness(recommendedSession),
    [openReadiness, recommendedSession],
  );
  const program = programs.data?.programs.find((p) => p.id === workout.catalog?.program?.id);
  const schedule = program?.schedule ?? null;
  const target = program ? getScheduledSessionsPerWeek(program as Program) : null;
  const scores = readiness.data;
  const pending =
    waitingChangeCount(home.operations) ||
    healthOps ||
    nutritionWaiting;
  const healthNotes = { error: healthError, setAside: healthSetAside };
  const allPending = pending || applePending || activityPending;
  const error =
    [
      ...storeHeaderMessages(home, healthNotes),
      bodyError,
      sleepError,
      appleSleep.error,
      appleError,
      activityError,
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
  const showHome = workout.signedIn && !healthDenied && !home.denied;
  // The header lists each store's set-aside notice beside its errors, behind its status icon. The
  // notice is seen once the owner has opened those details and closed them, and only the store that
  // showed one is acknowledged. A timer on the icon used to clear it unread (#3669 item 7).
  const shown = setAsideShown(showHome, home, healthNotes);
  const acknowledgeSetAside = () => {
    if (shown.home) {
      home.store?.acknowledgeSetAside().catch(() => {});
    }
    if (shown.health) {
      healthStore?.acknowledgeSetAside().catch(() => {});
    }
  };
  // Read when the sheet opens: the seed is the day's value at that moment, not a live reading.
  function bodyToday() {
    const state = healthStore?.getSnapshot();
    return state && !state.denied ? overlayBody(state.body, state.operations, today)?.today : undefined;
  }
  const { signups: adminSignups } = useAdminPending();
  // Identical functions on every render, so the memoised sections below skip a render when
  // nothing they show has changed.
  const stable = useStableCallbacks({
    refresh: () => void refresh(),
    toggleEditing: () => setEditing((value) => !value),
    acknowledgeSetAside,
    openMorning: () => setModal('morning'),
    openReview: () => navigation.openNutrition(true),
    openNutritionOn: (date: string) => navigation.openNutrition(false, date),
    openSleep: (date: string) =>
      navigation.openSleep ? navigation.openSleep(date) : navigation.openHealthDetail('sleep'),
  });
  return (
    <PageLayout
      landing
      title="Home"
      floatingAction={<CoachFab onPress={navigation.openCoach} />}
      hideHeader={showHome}
    >
      {!showHome ? (
        <View style={{ padding: theme.spacing.lg }}>
          <SignInCard
            otherwise={
              <>
                <StateCard
                  title="Connect your account"
                  message="Sign in to see your training, health and nutrition together."
                />
                <AppButton title="Sign in" onPress={navigation.openAccount} />
              </>
            }
          />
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
              today={today}
              timezone={timezone}
              user={profile.data?.user}
              avatar={profile.data?.user.avatar}
              error={error}
              pending={!!allPending}
              refreshing={manual || workout.refreshingManually}
              onRefresh={stable.refresh}
              onLayout={stable.toggleEditing}
              editing={editing}
              onProfile={profileDestination(adminSignups) === 'admin' ? navigation.openAdmin : navigation.openMore}
              onDetailsSeen={stable.acknowledgeSetAside}
              badge={adminSignups}
            />
            {newBlockPlace(sections) === 'top' && (
              <NewBlockCard openPrograms={navigation.openPrograms} />
            )}
            <TimezoneCard />
            <UnusualDayCard />
            <HomeEnergy
              onOpen={navigation.openHealthDetail}
              openDevices={navigation.openDevices}
              openData={navigation.openData}
            />
            {scores?.illnessAdvisory && scores.illnessFlag === 'watch' && (
              <AppText variant="finePrint" tone="muted">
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
              openMorning={stable.openMorning}
              openWeek={navigation.openWeek}
              openReview={stable.openReview}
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
                  onEdit={startEditing}
                  dragHandle={handle}
                >
                  {key === 'recommendation' ? (
                    <Stack key={key} gap="md">
                      <NewBlockCard openPrograms={navigation.openPrograms} />
                      <HomeRecommendation
                        trained={matched[today] ?? noSessions}
                        onReadiness={openReadiness}
                        onStart={navigation.openSession}
                        onResume={navigation.openWorkout}
                        openPrograms={navigation.openPrograms}
                        openExplanation={navigation.openExplanation}
                      />
                    </Stack>
                  ) : key === 'streak' ? (
                    <HomeTrainingSummary
                      key={key}
                      days={days}
                      today={today}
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
                      matched={matched}
                      today={today}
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
                      openNutrition={openNutritionToday}
                      openDetail={navigation.openHealthDetail}
                      openReadiness={openRecommendedReadiness}
                      openTraining={navigation.openStats}
                      openMorning={openMorning}
                      openCollection={navigation.openCollection}
                    />
                  )}
                </HomeSection>
              )}
            />
            {editing && <HiddenHomeSections />}
            <HomeTimeline
              openDay={navigation.openDay}
              openNutrition={stable.openNutritionOn}
              openSleep={stable.openSleep}
            />
          </Stack>
        </TabPanel>
      )}
      {modal === 'morning' && (
        <MorningCheckinSheet
          onClose={() => {
            setModal(null);
            void home.store?.mark(`morning-prompt:${today}`).catch(() => {});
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
          initial={metric === 'waterMl' ? null : (logSeedReading(metric, bodyToday()) as number | null)}
          onClose={() => setMetric(null)}
        />
      )}
    </PageLayout>
  );
}
/** The shell hands it identical props on most renders, so it skips them (#4708). */
export const HomeScreen = memo(HomeScreenImpl);
