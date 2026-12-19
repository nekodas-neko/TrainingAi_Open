import { deviceHealthName } from '../integrations/device-health/platform';
import { UndoProvider } from '../shared/ui/undo/UndoProvider';
import { ProfileDetailsScreen } from '../features/settings/screens/ProfileDetailsScreen';
import { SessionExplainScreen } from '../features/workouts/screens/SessionExplainScreen';
import { CoachProvider, useCoachLaunch, useCoachNavigator } from '../features/coach/CoachProvider';
import { CoachScreen } from '../features/coach/screens/CoachScreen';
import type { CoachScope } from '../features/coach/data/models';
import type { Destination } from '../features/coach/components/CoachWidget';
import { FriendProfileScreen } from '../features/social/screens/FriendProfileScreen';
import { FriendMealsScreen } from '../features/social/screens/FriendMealsScreen';
import { useEffect, useState } from 'react';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { AppProvider } from './providers/AppProvider';
import { LocalStorageProvider } from './providers/LocalStorageProvider';
import { AppStartupGate } from './providers/AppStartupGate';
import { useTheme } from '../shared/theme/ThemeProvider';
import { useGeistFonts } from '../shared/theme/font-loading';
import { PageLayout, Notice } from '../shared/ui';
import { useHealthContext } from '../features/health/HealthProvider';
import type { Tab } from './navigation/tabs';
import * as stack from './navigation/stack';
import { useStableCallbacks } from './navigation/useStableCallbacks';
import type { Entry, Route } from './navigation/stack';
import { TabBar } from './navigation/TabBar';
import { usePreviewControls } from '../integrations/web-preview/controls';
import { RetainedView } from '../shared/ui/RetainedView';
import { ScrollToTop } from '../shared/ui/ScrollToTop';
import { useAndroidBack } from '../shared/ui/useAndroidBack';
import { OpenAccountProvider } from '../features/account/OpenAccount';
import { OpenTrialsProvider } from '../features/trials/components/OpenTrials';
import { useMoreTabRequest } from './navigation/more-tab';
import { TrialLinksProvider } from '../features/trials/components/TrialLinks';
import { TrainerStoresPruner } from '../features/trials/data/useTrainerStoresPrune';
import { TrialSwitchGuard } from '../features/trials/components/TrialSwitchGuard';
import { clearAccountExports } from '../integrations/sharing/account-export';
import { AccountProvider, useAccountContext } from '../features/account/AccountProvider';
import { HomeScreen } from '../features/home/screens/HomeScreen';
import { HealthScreen, type HealthPanel } from '../features/health/screens/HealthScreen';
import {
  HealthDetailScreen,
  type HealthDetail,
} from '../features/health/screens/HealthDetailScreen';
import { WorkoutScreen } from '../features/workouts/screens/WorkoutScreen';
import { SessionScreen } from '../features/workouts/screens/SessionScreen';
import { WorkoutLogScreen } from '../features/workouts/screens/WorkoutLogScreen';
import { useWorkoutRefreshIfStale } from '../features/workouts/WorkoutProvider';
import { NutritionScreen } from '../features/nutrition/screens/NutritionScreen';
import { ProfileGoalsScreen } from '../features/settings/screens/ProfileGoalsScreen';
import { MoreScreen } from '../features/settings/screens/MoreScreen';
import { DataScreen } from '../features/health/screens/DataScreen';
import { SettingsScreen } from '../features/settings/screens/SettingsScreen';
import { ProgramsScreen } from '../features/programs/ProgramsScreen';
import { AIProgramBuilder } from '../features/programs/AIProgramBuilder';
import { ExerciseLibraryScreen } from '../features/workouts/screens/ExerciseLibraryScreen';
import { ActiveWorkoutBar } from '../features/workouts/components/ActiveWorkoutBar';
import { ClinicalScreen } from '../features/health/screens/ClinicalScreen';
import { HealthDayScreen } from '../features/health/screens/HealthDayScreen';
import { HealthWeekScreen } from '../features/health/screens/HealthWeekScreen';
import { PlanProgressScreen } from '../features/health/screens/PlanProgressScreen';
import { DataSyncScreen } from '../features/settings/screens/DataSyncScreen';
import { AccountScreen } from '../features/settings/screens/AccountScreen';
import { AboutScreen } from '../features/settings/screens/AboutScreen';
import { AdminConsoleScreen } from '../features/admin/screens/AdminConsoleScreen';
import { OuraScreen, takeInitialOuraReturn } from '../features/devices/screens/OuraScreen';
import { SignedInDevicesScreen } from '../features/devices/screens/SignedInDevicesScreen';
import { YearReviewScreen } from '../features/settings/screens/YearReviewScreen';
import { CollectionScreen } from '../features/collection/screens/CollectionScreen';
import { TrialsScreen } from '../features/trials/screens/TrialsScreen';
import { MovementBalanceTrialScreen } from '../features/trials/screens/MovementBalanceTrialScreen';
import { FriendsWeekTrialScreen } from '../features/trials/screens/FriendsWeekTrialScreen';
import { StreakWatchTrialScreen } from '../features/trials/screens/StreakWatchTrialScreen';
import { FriendReactionsTrialScreen } from '../features/trials/screens/FriendReactionsTrialScreen';
import { FriendChallengesTrialScreen } from '../features/trials/screens/FriendChallengesTrialScreen';
import { CollectionCompareTrialScreen } from '../features/trials/screens/CollectionCompareTrialScreen';
import { LiftCompareTrialScreen } from '../features/trials/screens/LiftCompareTrialScreen';
import { FriendPrWallTrialScreen } from '../features/trials/screens/FriendPrWallTrialScreen';
import { BeforeYouSendTrialScreen } from '../features/trials/screens/BeforeYouSendTrialScreen';
import { TraineeNotesTrialScreen } from '../features/trials/screens/TraineeNotesTrialScreen';
import { SendToSeveralTrialScreen } from '../features/trials/screens/SendToSeveralTrialScreen';
import { WhatISentTrialScreen } from '../features/trials/screens/WhatISentTrialScreen';
import { RepCheckTrialScreen } from '../features/trials/screens/RepCheckTrialScreen';
import { TraineePipelineTrialScreen } from '../features/trials/screens/TraineePipelineTrialScreen';
import { SleepStripTrialScreen } from '../features/trials/screens/SleepStripTrialScreen';
import { FeelScoreTrialScreen } from '../features/trials/screens/FeelScoreTrialScreen';
import { BodyChaptersTrialScreen } from '../features/trials/screens/BodyChaptersTrialScreen';
import { TaggedMorningsTrialScreen } from '../features/trials/screens/TaggedMorningsTrialScreen';
import { NightBreaksTrialScreen } from '../features/trials/screens/NightBreaksTrialScreen';
import { RestingHrReadingsTrialScreen } from '../features/trials/screens/RestingHrReadingsTrialScreen';
import { StepCalendarTrialScreen } from '../features/trials/screens/StepCalendarTrialScreen';
import { StepsSourcesTrialScreen } from '../features/trials/screens/StepsSourcesTrialScreen';
import { WaterScaleTrialScreen } from '../features/trials/screens/WaterScaleTrialScreen';
import { WhoRecordedTrialScreen } from '../features/trials/screens/WhoRecordedTrialScreen';
import { WearGapsTrialScreen } from '../features/trials/screens/WearGapsTrialScreen';
import { WhoSeesWhatTrialScreen } from '../features/trials/screens/WhoSeesWhatTrialScreen';
import { TrainingOthersTrialScreen } from '../features/trials/screens/TrainingOthersTrialScreen';
import { TapeMeasurementsTrialScreen } from '../features/trials/screens/TapeMeasurementsTrialScreen';
import { BehaviourInsightsTrialScreen } from '../features/trials/screens/BehaviourInsightsTrialScreen';
import { SelfExperimentTrialScreen } from '../features/trials/screens/SelfExperimentTrialScreen';
import { StrengthLevelsTrialScreen } from '../features/trials/screens/StrengthLevelsTrialScreen';
import { YourMonthTrialScreen } from '../features/trials/screens/YourMonthTrialScreen';
import { PlateLoaderTrialScreen } from '../features/trials/screens/PlateLoaderTrialScreen';
import { RepRangeRecordsTrialScreen } from '../features/trials/screens/RepRangeRecordsTrialScreen';
import { RecordAgeTrialScreen } from '../features/trials/screens/RecordAgeTrialScreen';
import { SleepDebtTrialScreen } from '../features/trials/screens/SleepDebtTrialScreen';
import { WeekdayWeekendTrialScreen } from '../features/trials/screens/WeekdayWeekendTrialScreen';
import { SupplementAdherenceTrialScreen } from '../features/trials/screens/SupplementAdherenceTrialScreen';
import { DeloadLookbackTrialScreen } from '../features/trials/screens/DeloadLookbackTrialScreen';
import { ReadinessLiftsTrialScreen } from '../features/trials/screens/ReadinessLiftsTrialScreen';
import { BestTimeTrialScreen } from '../features/trials/screens/BestTimeTrialScreen';
import { LastMealTrialScreen } from '../features/trials/screens/LastMealTrialScreen';
import { BeforeRecordsTrialScreen } from '../features/trials/screens/BeforeRecordsTrialScreen';
import { MealsAroundTrainingTrialScreen } from '../features/trials/screens/MealsAroundTrainingTrialScreen';
import { WeeklyTargetsTrialScreen } from '../features/trials/screens/WeeklyTargetsTrialScreen';
import { DayNotesTrialScreen } from '../features/trials/screens/DayNotesTrialScreen';
import { SessionLengthTrialScreen } from '../features/trials/screens/SessionLengthTrialScreen';
import { ChecklistTrialScreen } from '../features/trials/screens/ChecklistTrialScreen';
import { PacePlannerTrialScreen } from '../features/trials/screens/PacePlannerTrialScreen';
import { BedtimePlanTrialScreen } from '../features/trials/screens/BedtimePlanTrialScreen';
import { DeloadPreviewTrialScreen } from '../features/trials/screens/DeloadPreviewTrialScreen';
import { FoodGapTrialScreen } from '../features/trials/screens/FoodGapTrialScreen';
import { LateSessionsTrialScreen } from '../features/trials/screens/LateSessionsTrialScreen';
import { BestEffortsTrialScreen } from '../features/trials/screens/BestEffortsTrialScreen';
import { RecompLensTrialScreen } from '../features/trials/screens/RecompLensTrialScreen';
import { TrainingDaysTrialScreen } from '../features/trials/screens/TrainingDaysTrialScreen';
import { RepsLostTrialScreen } from '../features/trials/screens/RepsLostTrialScreen';
import { BigThreeDotsTrialScreen } from '../features/trials/screens/BigThreeDotsTrialScreen';
import { NutrientDaysTrialScreen } from '../features/trials/screens/NutrientDaysTrialScreen';
import { MealSlotsTrialScreen } from '../features/trials/screens/MealSlotsTrialScreen';
import { FoodSourcesTrialScreen } from '../features/trials/screens/FoodSourcesTrialScreen';
import { RouteRepeatsTrialScreen } from '../features/trials/screens/RouteRepeatsTrialScreen';
import { LiftTargetsTrialScreen } from '../features/trials/screens/LiftTargetsTrialScreen';
import { WarmUpLadderTrialScreen } from '../features/trials/screens/WarmUpLadderTrialScreen';
import { CheerQueueTrialScreen } from '../features/trials/screens/CheerQueueTrialScreen';
import { FriendsMilestonesTrialScreen } from '../features/trials/screens/FriendsMilestonesTrialScreen';
import { ProgramFollowTrialScreen } from '../features/trials/screens/ProgramFollowTrialScreen';
import { ChallengeSizerTrialScreen } from '../features/trials/screens/ChallengeSizerTrialScreen';
import { ProgramsSentTrialScreen } from '../features/trials/screens/ProgramsSentTrialScreen';
import { PreSessionFoodsTrialScreen } from '../features/trials/screens/PreSessionFoodsTrialScreen';
import { ProgramSheetTrialScreen } from '../features/trials/screens/ProgramSheetTrialScreen';
import { WhatsNewTrialScreen } from '../features/trials/screens/WhatsNewTrialScreen';
import { SinceYouLookedTrialScreen } from '../features/trials/screens/SinceYouLookedTrialScreen';
import { TeamWeekCatchUpTrialScreen } from '../features/trials/screens/TeamWeekCatchUpTrialScreen';
import { TeamWeekResultTrialScreen } from '../features/trials/screens/TeamWeekResultTrialScreen';
import { ProgramWeekFitTrialScreen } from '../features/trials/screens/ProgramWeekFitTrialScreen';
import { FriendsMealsProteinTrialScreen } from '../features/trials/screens/FriendsMealsProteinTrialScreen';
import { FriendsTonightLiftsTrialScreen } from '../features/trials/screens/FriendsTonightLiftsTrialScreen';
import { ZoneAnchorsTrialScreen } from '../features/trials/screens/ZoneAnchorsTrialScreen';
import { ZonesByDayTrialScreen } from '../features/trials/screens/ZonesByDayTrialScreen';
import { OtherCardioTrialScreen } from '../features/trials/screens/OtherCardioTrialScreen';
import { RunMileageTrialScreen } from '../features/trials/screens/RunMileageTrialScreen';
import { RunTimeClimbTrialScreen } from '../features/trials/screens/RunTimeClimbTrialScreen';
import { ShoeMileageTrialScreen } from '../features/trials/screens/ShoeMileageTrialScreen';
import { ChasingTrophyTrialScreen } from '../features/trials/screens/ChasingTrophyTrialScreen';
import { CrewTotalsTrialScreen } from '../features/trials/screens/CrewTotalsTrialScreen';
import { WeighInRhythmTrialScreen } from '../features/trials/screens/WeighInRhythmTrialScreen';
import { VolumeRecordsTrialScreen } from '../features/trials/screens/VolumeRecordsTrialScreen';
import { DataCoverageTrialScreen } from '../features/trials/screens/DataCoverageTrialScreen';
import { EatingWindowTrialScreen } from '../features/trials/screens/EatingWindowTrialScreen';
import { SessionTimeTrialScreen } from '../features/trials/screens/SessionTimeTrialScreen';
import { RunPacingTrialScreen } from '../features/trials/screens/RunPacingTrialScreen';
import { TogetherDaysTrialScreen } from '../features/trials/screens/TogetherDaysTrialScreen';
import { SleepRegularityTrialScreen } from '../features/trials/screens/SleepRegularityTrialScreen';
import { ProteinByMealTrialScreen } from '../features/trials/screens/ProteinByMealTrialScreen';
import { StreaksTrialScreen } from '../features/trials/screens/StreaksTrialScreen';
import { WeeklyRealityCheckTrialScreen } from '../features/trials/screens/WeeklyRealityCheckTrialScreen';
import { RaceTimesTrialScreen } from '../features/trials/screens/RaceTimesTrialScreen';

import { RunningScreen } from '../features/activities/screens/RunningScreen';
import { WalkScreen } from '../features/activities/screens/WalkScreen';
import { BaselinesScreen } from '../features/activities/screens/BaselinesScreen';
import { CardioScreen } from '../features/activities/screens/CardioScreen';
import { CardioPlanScreen } from '../features/activities/screens/CardioPlanScreen';
import { ActivityBoundary } from '../features/activities/screens/ActivityBoundary';
import { WeighInBanner } from '../features/devices/components/WeighInBanner';
import { AlertNavigation } from '../features/platform/components/AlertNavigation';
import { TooOldScreen, useTooOldNotice } from '../features/platform/components/TooOldNotice';
import type { EstimateRequest } from '../features/meal-plans/data/estimated-meals';
import {
  WorkoutStatusAccountGuard,
  WorkoutStatusSync,
} from '../features/workouts/status/WorkoutStatusSync';
import { DynamicBackground } from '../features/weather/components/DynamicBackground';
import type { BackgroundSection } from '../features/weather/data/background';
import { useWidgetLaunch } from '../features/widgets/useWidgetLaunch';
import { TrainInsteadSheet } from '../features/home/components/TrainInsteadSheet';
import { errorReporter, startupTimings } from '../core/reporting/index.ts';
import { StartupTimingMarks } from './StartupTimingMarks';
import { installErrorReporting } from '../core/reporting/install';

installErrorReporting();

// Its own component, so only this notice follows the Health readings, not the whole shell (#4777).
function DeviceHealthError() {
  const { error } = useHealthContext();
  return error ? (
    <Notice title={`Unable to read ${deviceHealthName}`} message={error} error />
  ) : null;
}

function AppShell() {
  const { dataReader } = useAccountContext();
  const accountKey = JSON.stringify([dataReader?.origin, dataReader?.userId]);
  const { theme } = useTheme();
  // #3754. The tab and the screens open over it. Opening pushes, Back pops, a tab clears.
  const [nav, setNav] = useState(stack.initialNavigation);
  const { tab } = nav;
  const current = stack.top(nav);
  const healthDetail = current?.screen === 'health-detail' ? current.detail : null;
  const detail = current && current.screen !== 'health-detail' ? current.screen : null;
  const open = (route: Route) => setNav((value) => stack.push(value, route));
  const openOn = (next: Tab, route: Route) => setNav((value) => stack.openOnTab(value, next, route));
  const back = () => setNav(stack.pop);
  const [healthPanel, setHealthPanel] = useState<HealthPanel>('training');
  // The widget's "Train instead" asks on Home; nothing is written until the person taps (#4623).
  const [askTrainInstead, setAskTrainInstead] = useState(false);
  const [nutritionReviewRequest, setNutritionReviewRequest] = useState({
    scope: '',
    count: 0,
  });
  const [mealEstimateRequest, setMealEstimateRequest] = useState<
    (EstimateRequest & { date: string; scope: string }) | null
  >(null);
  const [nutritionDateRequest, setNutritionDateRequest] = useState({
    scope: '',
    date: '',
    count: 0,
  });
  const [sleepRequest, setSleepRequest] = useState({ scope: '', date: '', count: 0 });
  // #3896 steps 6-7: every way in goes through the launcher, so the Coach knows what it was opened about.
  useCoachNavigator((scope) => open({ screen: 'coach', scope }));
  const launchCoach = useCoachLaunch();
  const openCoach = (scope: CoachScope = 'general') => launchCoach({}, scope);
  // The Coach stays under what it opens, so Back from Programs or the recorder returns to it.
  function coachDestination(destination: Destination) {
    if (destination === 'program_builder') open({ screen: 'programs' });
    if (destination === 'log_activity') open({ screen: 'activity-recording' });
    if (destination === 'profile') {
      selectTab('More');
    }
    if (destination === 'nutrition') {
      selectTab('Nutrition');
    }
  }
  const refreshWorkoutsIfStale = useWorkoutRefreshIfStale();
  function selectTab(next: Tab) {
    setNav((value) => stack.selectTab(value, next));
    if (next === 'Workout') {
      refreshWorkoutsIfStale();
    }
  }
  // Tapping the tab you are on scrolls it to the top.
  const moreTab = useMoreTabRequest();
  const [scrollTop, setScrollTop] = useState<Partial<Record<Tab, number>>>({});
  function pressTab(next: Tab) {
    if (next === tab && !current) {
      setScrollTop((value) => ({ ...value, [next]: (value[next] ?? 0) + 1 }));
    } else selectTab(next);
  }
  useEffect(() => {
    errorReporter.setScreen(detail ?? tab);
  }, [detail, tab]);
  // An Oura return that cold-started the app goes to the Oura screen, which finishes the connect.
  useEffect(() => {
    let active = true;
    void takeInitialOuraReturn().then((url) => {
      if (!active || !url) return;
      openOn('More', { screen: 'more-devices', ouraReturn: url });
    });
    return () => {
      active = false;
    };
    // Once, at launch: the link that started the app never changes.
  }, []);
  const openSession = (id: string, fullOverride = false) =>
    open({ screen: 'workout-session', sessionId: id, fullOverride });
  // A tap on a home-screen widget (#3268); dropped while signed out.
  useWidgetLaunch(!!dataReader, (target) => {
    if (target.kind === 'session') {
      openOn('Workout', { screen: 'workout-session', sessionId: target.id, fullOverride: false });
    } else if (target.kind === 'collection') {
      open({ screen: 'collection' });
    } else if (target.kind === 'train-instead') {
      // Opens Home and asks there; the choice is written when the person taps, never from a launch.
      selectTab('Home');
      setAskTrainInstead(true);
    } else selectTab(target.kind === 'home' ? 'Home' : target.kind === 'workout' ? 'Workout' : 'Nutrition');
  });
  const openSettings = () => open({ screen: 'settings' });
  const openWorkout = (id: string) => open({ screen: 'workout-log', workoutId: id });
  // A notification's workout: the Workout tab with it open, so Back lands on that tab.
  const openWorkoutFromAlert = (id: string) =>
    openOn('Workout', { screen: 'workout-log', workoutId: id });
  const openDay = (date: string) => open({ screen: 'health-day', date });
  const openWeek = (week: string) => open({ screen: 'health-week', week });
  const openPlanProgress = (fromRecap: boolean) =>
    open(fromRecap ? { screen: 'plan-progress', fromRecap: true } : { screen: 'plan-progress' });
  const openHealthDetail = (next: HealthDetail) => open({ screen: 'health-detail', detail: next });
  const openPrograms = () => open({ screen: 'programs' });
  const openActivity = () => open({ screen: 'activity-recording' });
  const fullScreen = !!current;
  // #3724. Below the server's minimum build, the notice covers the app; the data screen (export
  // and sync health) still opens over it, and the notice carries sign-out itself.
  const tooOld = useTooOldNotice();
  // #3761: the browser preview's screen script only; does nothing in any other build.
  usePreviewControls({
    selectTab,
    open: openOn,
    healthPanel: setHealthPanel,
    nutritionDate: (date) =>
      setNutritionDateRequest((value) => ({ scope: accountKey, date, count: value.count + 1 })),
    where: () => ({ tab, screen: current?.screen ?? null }),
  });
  // The five retained tab screens take their navigation from one object whose functions are the
  // same on every render, so a render of this shell does not reach a screen that did not change.
  const navigation = useStableCallbacks({
    openCoach: () => openCoach(),
    openNutritionCoach: () => openCoach('nutrition'),
    openHealthDetail,
    openHealthBody: () => {
      selectTab('Health');
      setHealthPanel('body');
    },
    openDay,
    openWeek,
    openNutrition: (review?: boolean, date?: string) => {
      selectTab('Nutrition');
      if (date) {
        setNutritionDateRequest((value) => ({
          scope: accountKey,
          date,
          count: value.count + 1,
        }));
      }
      if (review) {
        setNutritionReviewRequest((value) => ({ scope: accountKey, count: value.count + 1 }));
      }
    },
    openSleep: (date: string) => {
      selectTab('Health');
      setHealthPanel('body');
      setSleepRequest((value) => ({ scope: accountKey, date, count: value.count + 1 }));
    },
    openSession,
    openWorkout,
    openMore: () => selectTab('More'),
    openAdmin: () => open({ screen: 'more-admin' }),
    openPrograms,
    openExplanation: (id: string) => open({ screen: 'session-explain', sessionId: id }),
    openStats: () => {
      selectTab('Health');
      setHealthPanel('training');
    },
    openCollection: () => open({ screen: 'collection' }),
    openPlanProgress: () => openPlanProgress(false),
    openDevices: () => open({ screen: 'more-devices' }),
    openSettings,
    openCardio: () => open({ screen: 'cardio' }),
    openFriendProfile: (id: string) => open({ screen: 'friend-profile', friendId: id }),
    openAccount: () => open({ screen: 'more-account' }),
    openClinical: () => open({ screen: 'clinical' }),
    openGoals: () => open({ screen: 'profile-goals' }),
    openProfile: () => open({ screen: 'profile-details' }),
    openAppleHealth: () => open({ screen: 'health-data' }),
    openData: () => open({ screen: 'more-data' }),
    openAbout: () => open({ screen: 'more-about' }),
    openYear: () => open({ screen: 'year-review' }),
    openTrials: () => open({ screen: 'more-trials' }),
  });
  // Android Back with nothing open: any tab but Home goes Home; Home leaves the app. Registered
  // only then, so it never competes with an open screen's own handler.
  useAndroidBack(
    !tooOld && stack.rootBack(nav) === 'home' ? () => selectTab('Home') : undefined,
  );
  if (tooOld && detail !== 'more-data') {
    return (
      <SafeAreaView
        edges={['top', 'left', 'right', 'bottom']}
        style={{ flex: 1, backgroundColor: theme.colors.background }}
      >
        <StatusBar style={theme.mode === 'dark' ? 'light' : 'dark'} />
        <TooOldScreen notice={tooOld} onOpenData={() => openOn('More', { screen: 'more-data' })} />
      </SafeAreaView>
    );
  }
  function screenFor(entry: Entry) {
    switch (entry.screen) {
      case 'coach':
        // Drawn once per scope below, so a conversation outlives its visit.
        return null;
      case 'friend-profile':
        return (
          <FriendProfileScreen
            key={`${accountKey}:${entry.friendId}`}
            userId={entry.friendId}
            onBack={back}
            openMeals={() => open({ screen: 'friend-meals', friendId: entry.friendId })}
          />
        );
      case 'friend-meals':
        return (
          <FriendMealsScreen
            key={`${accountKey}:${entry.friendId}`}
            userId={entry.friendId}
            onBack={back}
          />
        );
      case 'running':
        return (
          <RunningScreen
            key={accountKey}
            onBack={back}
            openActivity={openActivity}
            openAccount={() => open({ screen: 'more-account' })}
            openPlanChoice={() => open({ screen: 'cardio-plan' })}
            startInSetup={'setup' in entry && entry.setup === true}
          />
        );
      case 'cardio-plan':
        return (
          <CardioPlanScreen
            key={accountKey}
            onBack={back}
            openRunningGoals={() => open({ screen: 'running', setup: true })}
          />
        );
      case 'guided-walk':
        return <WalkScreen key={accountKey} onBack={back} openActivity={openActivity} />;
      case 'fitness-baselines':
        return <BaselinesScreen key={accountKey} onBack={back} openActivity={openActivity} />;
      case 'cardio':
        return (
          <CardioScreen
            key={accountKey}
            onBack={back}
            openRunning={() => open({ screen: 'running' })}
            openPlanChoice={() => open({ screen: 'cardio-plan' })}
            openWalk={() => open({ screen: 'guided-walk' })}
            openBaselines={() => open({ screen: 'fitness-baselines' })}
            openActivity={openActivity}
            openAccount={() => open({ screen: 'more-account' })}
          />
        );
      case 'activity-recording':
        return (
          <ActivityBoundary key={accountKey} onBack={back} />
        );
      case 'more-data':
        return <DataSyncScreen onBack={back} />;
      case 'more-about':
        return <AboutScreen onBack={back} />;
      case 'more-admin':
        return <AdminConsoleScreen onBack={back} />;
      case 'more-account':
        return <AccountScreen onBack={back} />;
      case 'more-devices':
        return (
          <OuraScreen
            initialReturn={entry.ouraReturn ?? null}
            onBack={back}
            openSignedInDevices={() => open({ screen: 'more-signed-in-devices' })}
          />
        );
      case 'more-signed-in-devices':
        return <SignedInDevicesScreen onBack={back} />;
      case 'year-review':
        return <YearReviewScreen onBack={back} openAccount={() => open({ screen: 'more-account' })} />;
      case 'collection':
        return <CollectionScreen onBack={back} />;
      case 'more-trials':
        return (
          <TrialsScreen
            key={accountKey}
            onBack={back}
            openTrial={(screen) => open({ screen })}
            openAccount={() => open({ screen: 'more-account' })}
          />
        );
      case 'more-trial-movement':
        return <MovementBalanceTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-tape':
        return <TapeMeasurementsTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-behaviour':
        return <BehaviourInsightsTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-experiment':
        return <SelfExperimentTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-strength':
        return <StrengthLevelsTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-plates':
        return <PlateLoaderTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-rep-records':
        return <RepRangeRecordsTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-record-age':
        return <RecordAgeTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-sleep-debt':
        return <SleepDebtTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-weekday-weekend':
        return <WeekdayWeekendTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-supplement-adherence':
        return <SupplementAdherenceTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-deload-lookback':
        return <DeloadLookbackTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-readiness-lifts':
        return <ReadinessLiftsTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-best-time':
        return <BestTimeTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-last-meal':
        return <LastMealTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-late-sessions':
        return <LateSessionsTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-before-records':
        return <BeforeRecordsTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-food-gap':
        return <FoodGapTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-deload-preview':
        return <DeloadPreviewTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-bedtime':
        return <BedtimePlanTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-pace-planner':
        return <PacePlannerTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-checklist':
        return <ChecklistTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-session-length':
        return <SessionLengthTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-day-notes':
        return <DayNotesTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-weekly-targets':
        return <WeeklyTargetsTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-meals-around-training':
        return <MealsAroundTrainingTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-best-efforts':
        return <BestEffortsTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-recomp-lens':
        return <RecompLensTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-training-days':
        return <TrainingDaysTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-big-three-dots':
        return <BigThreeDotsTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-food-sources':
        return <FoodSourcesTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-nutrient-days':
        return <NutrientDaysTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-meal-slots':
        return <MealSlotsTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-route-repeats':
        return <RouteRepeatsTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-lift-targets':
        return <LiftTargetsTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-warm-up-ladder':
        return <WarmUpLadderTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-cheer-queue':
        return <CheerQueueTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-friends-milestones':
        return <FriendsMilestonesTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-challenge-sizer':
        return <ChallengeSizerTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-programs-sent':
        return <ProgramsSentTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-pre-session-foods':
        return <PreSessionFoodsTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-program-sheet':
        return <ProgramSheetTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-whats-new':
        return <WhatsNewTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-since-you-looked':
        return <SinceYouLookedTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-team-week-catch-up':
        return <TeamWeekCatchUpTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-team-week-result':
        return <TeamWeekResultTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-friends-tonight-lifts':
        return <FriendsTonightLiftsTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-program-week-fit':
        return <ProgramWeekFitTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-friends-meals-protein':
        return <FriendsMealsProteinTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-before-you-send':
        return <BeforeYouSendTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-trainee-notes':
        return <TraineeNotesTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-send-to-several':
        return <SendToSeveralTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-what-i-sent':
        return <WhatISentTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-rep-check':
        return <RepCheckTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-trainee-pipeline':
        return <TraineePipelineTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-resting-hr-readings':
        return <RestingHrReadingsTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-steps-sources':
        return <StepsSourcesTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-water-scale':
        return <WaterScaleTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-who-recorded':
        return <WhoRecordedTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-sleep-strip':
        return <SleepStripTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-feel-score':
        return <FeelScoreTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-body-chapters':
        return <BodyChaptersTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-tagged-mornings':
        return <TaggedMorningsTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-night-breaks':
        return <NightBreaksTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-step-calendar':
        return <StepCalendarTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-wear-gaps':
        return <WearGapsTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-who-sees-what':
        return (
          <WhoSeesWhatTrialScreen
            key={accountKey}
            onBack={back}
            openFriends={navigation.openMore}
            openNutrition={() => navigation.openNutrition()}
            openTraining={() => open({ screen: 'more-trial-trainer' })}
          />
        );
      case 'more-trial-program-follow':
        return <ProgramFollowTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-zone-anchors':
        return <ZoneAnchorsTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-zones-by-day':
        return <ZonesByDayTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-other-cardio':
        return <OtherCardioTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-run-mileage':
        return <RunMileageTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-run-time-climb':
        return <RunTimeClimbTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-shoe-mileage':
        return <ShoeMileageTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-crew-totals':
        return <CrewTotalsTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-chasing-trophy':
        return (
          <ChasingTrophyTrialScreen
            key={accountKey}
            onBack={back}
            openProfile={(id) => open({ screen: 'friend-profile', friendId: id })}
          />
        );
      case 'more-trial-weigh-in-rhythm':
        return <WeighInRhythmTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-reps-lost':
        return <RepsLostTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-volume-records':
        return <VolumeRecordsTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-data-coverage':
        return <DataCoverageTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-eating-window':
        return <EatingWindowTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-session-time':
        return <SessionTimeTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-run-pacing':
        return <RunPacingTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-together-days':
        return (
          <TogetherDaysTrialScreen
            key={accountKey}
            onBack={back}
            openProfile={(id) => open({ screen: 'friend-profile', friendId: id })}
          />
        );
      case 'more-trial-sleep-regularity':
        return <SleepRegularityTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-protein':
        return <ProteinByMealTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-month':
        return <YourMonthTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-pr-wall':
        return (
          <FriendPrWallTrialScreen
            key={accountKey}
            onBack={back}
            openProfile={(id) => open({ screen: 'friend-profile', friendId: id })}
          />
        );
      case 'more-trial-friends-week':
        return <FriendsWeekTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-reactions':
        return <FriendReactionsTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-challenges':
        return <FriendChallengesTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-streak-watch':
        return (
          <StreakWatchTrialScreen
            key={accountKey}
            onBack={back}
            openProfile={(id) => open({ screen: 'friend-profile', friendId: id })}
          />
        );
      case 'more-trial-collection':
        return (
          <CollectionCompareTrialScreen
            key={accountKey}
            onBack={back}
            openProfile={(id) => open({ screen: 'friend-profile', friendId: id })}
          />
        );
      case 'more-trial-lifts':
        return (
          <LiftCompareTrialScreen
            key={accountKey}
            onBack={back}
            openProfile={(id) => open({ screen: 'friend-profile', friendId: id })}
          />
        );
      case 'more-trial-streaks':
        return <StreaksTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-race-times':
        return <RaceTimesTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-weekly-reality-check':
        return <WeeklyRealityCheckTrialScreen key={accountKey} onBack={back} />;
      case 'more-trial-trainer':
        return <TrainingOthersTrialScreen key={accountKey} onBack={back} openPrograms={openPrograms} />;
      case 'health-detail':
        return (
          <HealthDetailScreen
            key={`${entry.detail}:${accountKey}`}
            detail={entry.detail}
            onBack={back}
          />
        );
      case 'workout-log':
        return (
          <WorkoutLogScreen
            openCoach={() => openCoach()}
            openPlanProgress={() => openPlanProgress(true)}
            workoutId={entry.workoutId}
            openAccount={() => open({ screen: 'more-account' })}
            closeWorkout={back}
            minimizeWorkout={() => selectTab('Home')}
          />
        );
      case 'session-explain':
        return (
          <SessionExplainScreen
            key={`${accountKey}:${entry.sessionId}`}
            sessionId={entry.sessionId}
            onBack={back}
          />
        );
      case 'workout-session':
        return (
          <SessionScreen
            sessionId={entry.sessionId}
            initialFullOverride={entry.fullOverride}
            openAccount={() => open({ screen: 'more-account' })}
            // The workout takes the session's place: closing it returns to where the session
            // was opened from, not to a session that has already been started.
            openWorkout={(id) =>
              setNav((value) => stack.replaceTop(value, { screen: 'workout-log', workoutId: id }))
            }
            closeSession={back}
          />
        );
      case 'programs':
        return (
          <ProgramsScreen
            onBack={back}
            openBuilder={() => open({ screen: 'program-builder' })}
            openInjuries={() => {
              selectTab('Health');
              setHealthPanel('body');
            }}
          />
        );
      case 'program-builder':
        return <AIProgramBuilder onBack={back} onSaved={back} />;
      case 'exercise-library':
        return <ExerciseLibraryScreen onBack={back} />;
      case 'profile-goals':
        return (
          <ProfileGoalsScreen
            onBack={back}
            openProfile={() => open({ screen: 'profile-details' })}
            openAccount={() => open({ screen: 'more-account' })}
          />
        );
      case 'profile-details':
        return (
          <ProfileDetailsScreen
            onBack={back}
            openAccount={() => open({ screen: 'more-account' })}
            openClinical={() => open({ screen: 'clinical' })}
            openBaselines={() => open({ screen: 'fitness-baselines' })}
            openHealthBody={() => {
              selectTab('Health');
              setHealthPanel('body');
            }}
          />
        );
      case 'clinical':
        return <ClinicalScreen key={accountKey} onBack={back} />;
      case 'health-day':
        return (
          <HealthDayScreen
            key={`${accountKey}:${entry.date}`}
            initialDate={entry.date}
            onBack={back}
          />
        );
      case 'health-week':
        return (
          <HealthWeekScreen key={`${accountKey}:${entry.week}`} week={entry.week} onBack={back} />
        );
      case 'plan-progress':
        return <PlanProgressScreen key={accountKey} onBack={back} fromRecap={entry.fromRecap} />;
      case 'health-data':
      case 'settings':
        return (
          <PageLayout
            title={entry.screen === 'health-data' ? deviceHealthName : 'Settings'}
            onBack={back}
            scroll
            contentStyle={{ paddingBottom: theme.spacing.xxl, gap: theme.spacing.xl }}
          >
            {entry.screen === 'health-data' ? <DataScreen /> : <SettingsScreen />}
            {entry.screen === 'health-data' && <DeviceHealthError />}
          </PageLayout>
        );
    }
  }
  return (
    <SafeAreaView
      edges={fullScreen ? ['top', 'left', 'right', 'bottom'] : ['top', 'left', 'right']}
      style={{ flex: 1, backgroundColor: theme.colors.background }}
    >
      <StatusBar style={theme.mode === 'dark' ? 'light' : 'dark'} />
      <DynamicBackground
        section={tab.toLowerCase() as BackgroundSection}
        detail={detail}
        healthDetail={healthDetail}
      />
      {askTrainInstead && <TrainInsteadSheet key={accountKey} onClose={() => setAskTrainInstead(false)} />}
      <RetainedView key={`home:${accountKey}`} active={!current && tab === 'Home'}>
        <ScrollToTop.Provider value={scrollTop.Home ?? 0}>
          <HomeScreen
            openCoach={navigation.openCoach}
            openHealthDetail={navigation.openHealthDetail}
            openHealthBody={navigation.openHealthBody}
            openDay={navigation.openDay}
            openWeek={navigation.openWeek}
            openNutrition={navigation.openNutrition}
            openSleep={navigation.openSleep}
            openSession={navigation.openSession}
            openWorkout={navigation.openWorkout}
            openMore={navigation.openMore}
            openAccount={navigation.openAccount}
            openAdmin={navigation.openAdmin}
            openPrograms={navigation.openPrograms}
            openExplanation={navigation.openExplanation}
            openStats={navigation.openStats}
            openCollection={navigation.openCollection}
          />
        </ScrollToTop.Provider>
      </RetainedView>
      <RetainedView key={`health:${accountKey}`} active={!current && tab === 'Health'}>
        <ScrollToTop.Provider value={scrollTop.Health ?? 0}>
          <HealthScreen
            sleepRequest={sleepRequest.scope === accountKey ? sleepRequest : undefined}
            panel={healthPanel}
            onPanelChange={setHealthPanel}
            openDetail={navigation.openHealthDetail}
            openPlanProgress={navigation.openPlanProgress}
            openDevices={navigation.openDevices}
            openPrograms={navigation.openPrograms}
            openAccount={navigation.openAccount}
            openDay={navigation.openDay}
            openWeek={navigation.openWeek}
          />
        </ScrollToTop.Provider>
      </RetainedView>
      <RetainedView key={`workout:${accountKey}`} active={!current && tab === 'Workout'}>
        <WorkoutScreen
          openCardio={navigation.openCardio}
          openAccount={navigation.openAccount}
          openWorkout={navigation.openWorkout}
          openSession={navigation.openSession}
          openPrograms={navigation.openPrograms}
        />
      </RetainedView>
      <RetainedView key={`nutrition:${accountKey}`} active={!current && tab === 'Nutrition'}>
        <ScrollToTop.Provider value={scrollTop.Nutrition ?? 0}>
          <NutritionScreen
            openCoach={navigation.openNutritionCoach}
            openAccount={navigation.openAccount}
            dateRequest={
              nutritionDateRequest.scope === accountKey ? nutritionDateRequest : undefined
            }
            reviewRequest={
              nutritionReviewRequest.scope === accountKey ? nutritionReviewRequest.count : 0
            }
            estimateRequest={
              mealEstimateRequest?.scope === accountKey ? mealEstimateRequest : null
            }
          />
        </ScrollToTop.Provider>
      </RetainedView>
      <RetainedView key={`more:${accountKey}`} active={!current && tab === 'More'}>
        <ScrollToTop.Provider value={scrollTop.More ?? 0}>
          <MoreScreen
            tabRequest={moreTab.request}
            openFriendProfile={navigation.openFriendProfile}
            openSettings={navigation.openSettings}
            openAccount={navigation.openAccount}
            openPrograms={navigation.openPrograms}
            openClinical={navigation.openClinical}
            openGoals={navigation.openGoals}
            openProfile={navigation.openProfile}
            openAppleHealth={navigation.openAppleHealth}
            openData={navigation.openData}
            openDevices={navigation.openDevices}
            openAbout={navigation.openAbout}
            openAdmin={navigation.openAdmin}
            openYear={navigation.openYear}
            openCollection={navigation.openCollection}
            openTrials={navigation.openTrials}
          />
        </ScrollToTop.Provider>
      </RetainedView>
      {(['general', 'nutrition'] as const).map((scope) => (
        <RetainedView
          key={`coach:${accountKey}:${scope}`}
          active={current?.screen === 'coach' && current.scope === scope}
        >
          <CoachScreen scope={scope} onBack={back} onNavigate={coachDestination} />
        </RetainedView>
      ))}
      {/* Every open screen stays alive under the one on top, so Back finds it as it was left. */}
      {nav.stack.map((entry) =>
        entry.screen === 'coach' ? null : (
          <RetainedView key={`${entry.key}:${accountKey}`} active={entry === current}>
            <OpenAccountProvider open={() => open({ screen: 'more-account' })}>
              {/* The hub is returned to if it is already on the stack, not opened twice. */}
              <OpenTrialsProvider open={() => open({ screen: 'more-trials' })}>
                <TrainerStoresPruner />
                {/* Where a count on a Trial opens: Friends is More's Friends view; the other two are Trial lists. */}
                <TrialLinksProvider
                  links={{
                    friends: () => {
                      moreTab.ask('friends');
                      selectTab('More');
                    },
                    reactions: () => open({ screen: 'more-trial-reactions' }),
                    challenges: () => open({ screen: 'more-trial-challenges' }),
                    friendMeals: (friendId) => open({ screen: 'friend-meals', friendId }),
                  }}
                >
                  <TrialSwitchGuard screen={entry.screen} onBack={back}>
                    {screenFor(entry)}
                  </TrialSwitchGuard>
                </TrialLinksProvider>
              </OpenTrialsProvider>
            </OpenAccountProvider>
          </RetainedView>
        ),
      )}
      {!fullScreen && <ActiveWorkoutBar onResume={openWorkout} />}
      <AlertNavigation
        onMealEstimate={(request) => setMealEstimateRequest({ ...request, scope: accountKey })}
        onWorkout={openWorkoutFromAlert}
        onWalk={() => openOn('Workout', { screen: 'activity-recording' })}
        onTab={selectTab}
        onHealthDetail={(next) => openOn('Health', { screen: 'health-detail', detail: next })}
        onReview={() => {
          selectTab('Nutrition');
          setNutritionReviewRequest((value) => ({
            scope: accountKey,
            count: value.count + 1,
          }));
        }}
        onWeek={(week) => openOn('Health', { screen: 'health-week', week })}
      />
      <WorkoutStatusSync
        onWorkout={openWorkoutFromAlert}
        onWorkoutTab={() => selectTab('Workout')}
      />
      {!fullScreen && <TabBar selected={tab} onSelect={pressTab} />}
      <WeighInBanner />
      <StartupTimingMarks />
    </SafeAreaView>
  );
}
/** Reports go out as the signed-in account; while signed out they wait in the reporter's queue. */
function ErrorReportConnection() {
  const { dataReader } = useAccountContext();
  useEffect(() => {
    errorReporter.connect(
      dataReader?.userId ?? null,
      dataReader ? (path, body) => dataReader.post(path, body) : null,
    );
    startupTimings.connect(
      dataReader?.userId ?? null,
      dataReader ? (path, body) => dataReader.post(path, body) : null,
    );
  }, [dataReader]);
  return null;
}
/**
 * A finished data export stays in the cache until the app it was shared with has read it (#4483).
 * It is cleared at the next launch and whenever the signed-in account changes, so one person's
 * export is never left on the phone for the next.
 */
function ExportFileCleanup() {
  const { dataReader } = useAccountContext();
  const who = dataReader?.userId ?? null;
  useEffect(() => {
    clearAccountExports();
  }, [who]);
  return null;
}
function NativeInteractions() {
  const { dataReader } = useAccountContext();
  const scope = JSON.stringify([dataReader?.origin, dataReader?.userId]);
  return (
    <UndoProvider key={scope}>
      <CoachProvider>
        <AppShell />
      </CoachProvider>
    </UndoProvider>
  );
}
export default function App() {
  useGeistFonts();
  return (
    <SafeAreaProvider>
      <AccountProvider>
        <ErrorReportConnection />
        <WorkoutStatusAccountGuard />
        <ExportFileCleanup />
        <LocalStorageProvider>
          <AppProvider>
            <AppStartupGate>
              <NativeInteractions />
            </AppStartupGate>
          </AppProvider>
        </LocalStorageProvider>
      </AccountProvider>
    </SafeAreaProvider>
  );
}
