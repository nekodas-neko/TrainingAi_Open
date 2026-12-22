// Trial screens load on first open, not at launch (#4952): a `require` runs when a screen is first drawn.
// Metro evaluates a module only when its `require` runs, so the ~100 screens and their schemas stay out of cold start.
// A new Trial adds one line here; tests/trial-screens-4952.test.ts fails if the registry has a screen this map lacks.
import type { ComponentType } from 'react';
import type { TrialScreen } from '../features/trials/registry.ts';

/**
 * Every prop App passes to a Trial screen, all required, so a screen that needs a prop App never passes fails the
 * type check (no cast below switches it off).
 */
export type TrialScreenProps = {
  onBack: () => void;
  openProfile: (id: string) => void;
  openFriends: () => void;
  openNutrition: () => void;
  openTraining: () => void;
  openPrograms: () => void;
};

type Loader = () => ComponentType<TrialScreenProps>;

export const TRIAL_SCREEN_LOADERS: Record<TrialScreen, Loader> = {
  'more-trial-movement': () =>
    (require('../features/trials/screens/MovementBalanceTrialScreen') as typeof import('../features/trials/screens/MovementBalanceTrialScreen')).MovementBalanceTrialScreen,
  'more-trial-tape': () =>
    (require('../features/trials/screens/TapeMeasurementsTrialScreen') as typeof import('../features/trials/screens/TapeMeasurementsTrialScreen')).TapeMeasurementsTrialScreen,
  'more-trial-behaviour': () =>
    (require('../features/trials/screens/BehaviourInsightsTrialScreen') as typeof import('../features/trials/screens/BehaviourInsightsTrialScreen')).BehaviourInsightsTrialScreen,
  'more-trial-experiment': () =>
    (require('../features/trials/screens/SelfExperimentTrialScreen') as typeof import('../features/trials/screens/SelfExperimentTrialScreen')).SelfExperimentTrialScreen,
  'more-trial-strength': () =>
    (require('../features/trials/screens/StrengthLevelsTrialScreen') as typeof import('../features/trials/screens/StrengthLevelsTrialScreen')).StrengthLevelsTrialScreen,
  'more-trial-plates': () =>
    (require('../features/trials/screens/PlateLoaderTrialScreen') as typeof import('../features/trials/screens/PlateLoaderTrialScreen')).PlateLoaderTrialScreen,
  'more-trial-rep-records': () =>
    (require('../features/trials/screens/RepRangeRecordsTrialScreen') as typeof import('../features/trials/screens/RepRangeRecordsTrialScreen')).RepRangeRecordsTrialScreen,
  'more-trial-record-age': () =>
    (require('../features/trials/screens/RecordAgeTrialScreen') as typeof import('../features/trials/screens/RecordAgeTrialScreen')).RecordAgeTrialScreen,
  'more-trial-sleep-debt': () =>
    (require('../features/trials/screens/SleepDebtTrialScreen') as typeof import('../features/trials/screens/SleepDebtTrialScreen')).SleepDebtTrialScreen,
  'more-trial-weekday-weekend': () =>
    (require('../features/trials/screens/WeekdayWeekendTrialScreen') as typeof import('../features/trials/screens/WeekdayWeekendTrialScreen')).WeekdayWeekendTrialScreen,
  'more-trial-supplement-adherence': () =>
    (require('../features/trials/screens/SupplementAdherenceTrialScreen') as typeof import('../features/trials/screens/SupplementAdherenceTrialScreen')).SupplementAdherenceTrialScreen,
  'more-trial-deload-lookback': () =>
    (require('../features/trials/screens/DeloadLookbackTrialScreen') as typeof import('../features/trials/screens/DeloadLookbackTrialScreen')).DeloadLookbackTrialScreen,
  'more-trial-readiness-lifts': () =>
    (require('../features/trials/screens/ReadinessLiftsTrialScreen') as typeof import('../features/trials/screens/ReadinessLiftsTrialScreen')).ReadinessLiftsTrialScreen,
  'more-trial-best-time': () =>
    (require('../features/trials/screens/BestTimeTrialScreen') as typeof import('../features/trials/screens/BestTimeTrialScreen')).BestTimeTrialScreen,
  'more-trial-last-meal': () =>
    (require('../features/trials/screens/LastMealTrialScreen') as typeof import('../features/trials/screens/LastMealTrialScreen')).LastMealTrialScreen,
  'more-trial-late-sessions': () =>
    (require('../features/trials/screens/LateSessionsTrialScreen') as typeof import('../features/trials/screens/LateSessionsTrialScreen')).LateSessionsTrialScreen,
  'more-trial-before-records': () =>
    (require('../features/trials/screens/BeforeRecordsTrialScreen') as typeof import('../features/trials/screens/BeforeRecordsTrialScreen')).BeforeRecordsTrialScreen,
  'more-trial-food-gap': () =>
    (require('../features/trials/screens/FoodGapTrialScreen') as typeof import('../features/trials/screens/FoodGapTrialScreen')).FoodGapTrialScreen,
  'more-trial-deload-preview': () =>
    (require('../features/trials/screens/DeloadPreviewTrialScreen') as typeof import('../features/trials/screens/DeloadPreviewTrialScreen')).DeloadPreviewTrialScreen,
  'more-trial-bedtime': () =>
    (require('../features/trials/screens/BedtimePlanTrialScreen') as typeof import('../features/trials/screens/BedtimePlanTrialScreen')).BedtimePlanTrialScreen,
  'more-trial-pace-planner': () =>
    (require('../features/trials/screens/PacePlannerTrialScreen') as typeof import('../features/trials/screens/PacePlannerTrialScreen')).PacePlannerTrialScreen,
  'more-trial-checklist': () =>
    (require('../features/trials/screens/ChecklistTrialScreen') as typeof import('../features/trials/screens/ChecklistTrialScreen')).ChecklistTrialScreen,
  'more-trial-session-length': () =>
    (require('../features/trials/screens/SessionLengthTrialScreen') as typeof import('../features/trials/screens/SessionLengthTrialScreen')).SessionLengthTrialScreen,
  'more-trial-day-notes': () =>
    (require('../features/trials/screens/DayNotesTrialScreen') as typeof import('../features/trials/screens/DayNotesTrialScreen')).DayNotesTrialScreen,
  'more-trial-weekly-targets': () =>
    (require('../features/trials/screens/WeeklyTargetsTrialScreen') as typeof import('../features/trials/screens/WeeklyTargetsTrialScreen')).WeeklyTargetsTrialScreen,
  'more-trial-meals-around-training': () =>
    (require('../features/trials/screens/MealsAroundTrainingTrialScreen') as typeof import('../features/trials/screens/MealsAroundTrainingTrialScreen')).MealsAroundTrainingTrialScreen,
  'more-trial-best-efforts': () =>
    (require('../features/trials/screens/BestEffortsTrialScreen') as typeof import('../features/trials/screens/BestEffortsTrialScreen')).BestEffortsTrialScreen,
  'more-trial-recomp-lens': () =>
    (require('../features/trials/screens/RecompLensTrialScreen') as typeof import('../features/trials/screens/RecompLensTrialScreen')).RecompLensTrialScreen,
  'more-trial-training-days': () =>
    (require('../features/trials/screens/TrainingDaysTrialScreen') as typeof import('../features/trials/screens/TrainingDaysTrialScreen')).TrainingDaysTrialScreen,
  'more-trial-big-three-dots': () =>
    (require('../features/trials/screens/BigThreeDotsTrialScreen') as typeof import('../features/trials/screens/BigThreeDotsTrialScreen')).BigThreeDotsTrialScreen,
  'more-trial-food-sources': () =>
    (require('../features/trials/screens/FoodSourcesTrialScreen') as typeof import('../features/trials/screens/FoodSourcesTrialScreen')).FoodSourcesTrialScreen,
  'more-trial-nutrient-days': () =>
    (require('../features/trials/screens/NutrientDaysTrialScreen') as typeof import('../features/trials/screens/NutrientDaysTrialScreen')).NutrientDaysTrialScreen,
  'more-trial-meal-slots': () =>
    (require('../features/trials/screens/MealSlotsTrialScreen') as typeof import('../features/trials/screens/MealSlotsTrialScreen')).MealSlotsTrialScreen,
  'more-trial-route-repeats': () =>
    (require('../features/trials/screens/RouteRepeatsTrialScreen') as typeof import('../features/trials/screens/RouteRepeatsTrialScreen')).RouteRepeatsTrialScreen,
  'more-trial-lift-targets': () =>
    (require('../features/trials/screens/LiftTargetsTrialScreen') as typeof import('../features/trials/screens/LiftTargetsTrialScreen')).LiftTargetsTrialScreen,
  'more-trial-warm-up-ladder': () =>
    (require('../features/trials/screens/WarmUpLadderTrialScreen') as typeof import('../features/trials/screens/WarmUpLadderTrialScreen')).WarmUpLadderTrialScreen,
  'more-trial-cheer-queue': () =>
    (require('../features/trials/screens/CheerQueueTrialScreen') as typeof import('../features/trials/screens/CheerQueueTrialScreen')).CheerQueueTrialScreen,
  'more-trial-friends-milestones': () =>
    (require('../features/trials/screens/FriendsMilestonesTrialScreen') as typeof import('../features/trials/screens/FriendsMilestonesTrialScreen')).FriendsMilestonesTrialScreen,
  'more-trial-challenge-sizer': () =>
    (require('../features/trials/screens/ChallengeSizerTrialScreen') as typeof import('../features/trials/screens/ChallengeSizerTrialScreen')).ChallengeSizerTrialScreen,
  'more-trial-programs-sent': () =>
    (require('../features/trials/screens/ProgramsSentTrialScreen') as typeof import('../features/trials/screens/ProgramsSentTrialScreen')).ProgramsSentTrialScreen,
  'more-trial-pre-session-foods': () =>
    (require('../features/trials/screens/PreSessionFoodsTrialScreen') as typeof import('../features/trials/screens/PreSessionFoodsTrialScreen')).PreSessionFoodsTrialScreen,
  'more-trial-program-sheet': () =>
    (require('../features/trials/screens/ProgramSheetTrialScreen') as typeof import('../features/trials/screens/ProgramSheetTrialScreen')).ProgramSheetTrialScreen,
  'more-trial-whats-new': () =>
    (require('../features/trials/screens/WhatsNewTrialScreen') as typeof import('../features/trials/screens/WhatsNewTrialScreen')).WhatsNewTrialScreen,
  'more-trial-since-you-looked': () =>
    (require('../features/trials/screens/SinceYouLookedTrialScreen') as typeof import('../features/trials/screens/SinceYouLookedTrialScreen')).SinceYouLookedTrialScreen,
  'more-trial-team-week-catch-up': () =>
    (require('../features/trials/screens/TeamWeekCatchUpTrialScreen') as typeof import('../features/trials/screens/TeamWeekCatchUpTrialScreen')).TeamWeekCatchUpTrialScreen,
  'more-trial-team-week-result': () =>
    (require('../features/trials/screens/TeamWeekResultTrialScreen') as typeof import('../features/trials/screens/TeamWeekResultTrialScreen')).TeamWeekResultTrialScreen,
  'more-trial-friends-tonight-lifts': () =>
    (require('../features/trials/screens/FriendsTonightLiftsTrialScreen') as typeof import('../features/trials/screens/FriendsTonightLiftsTrialScreen')).FriendsTonightLiftsTrialScreen,
  'more-trial-program-week-fit': () =>
    (require('../features/trials/screens/ProgramWeekFitTrialScreen') as typeof import('../features/trials/screens/ProgramWeekFitTrialScreen')).ProgramWeekFitTrialScreen,
  'more-trial-friends-meals-protein': () =>
    (require('../features/trials/screens/FriendsMealsProteinTrialScreen') as typeof import('../features/trials/screens/FriendsMealsProteinTrialScreen')).FriendsMealsProteinTrialScreen,
  'more-trial-before-you-send': () =>
    (require('../features/trials/screens/BeforeYouSendTrialScreen') as typeof import('../features/trials/screens/BeforeYouSendTrialScreen')).BeforeYouSendTrialScreen,
  'more-trial-trainee-notes': () =>
    (require('../features/trials/screens/TraineeNotesTrialScreen') as typeof import('../features/trials/screens/TraineeNotesTrialScreen')).TraineeNotesTrialScreen,
  'more-trial-send-to-several': () =>
    (require('../features/trials/screens/SendToSeveralTrialScreen') as typeof import('../features/trials/screens/SendToSeveralTrialScreen')).SendToSeveralTrialScreen,
  'more-trial-what-i-sent': () =>
    (require('../features/trials/screens/WhatISentTrialScreen') as typeof import('../features/trials/screens/WhatISentTrialScreen')).WhatISentTrialScreen,
  'more-trial-rep-check': () =>
    (require('../features/trials/screens/RepCheckTrialScreen') as typeof import('../features/trials/screens/RepCheckTrialScreen')).RepCheckTrialScreen,
  'more-trial-trainee-pipeline': () =>
    (require('../features/trials/screens/TraineePipelineTrialScreen') as typeof import('../features/trials/screens/TraineePipelineTrialScreen')).TraineePipelineTrialScreen,
  'more-trial-resting-hr-readings': () =>
    (require('../features/trials/screens/RestingHrReadingsTrialScreen') as typeof import('../features/trials/screens/RestingHrReadingsTrialScreen')).RestingHrReadingsTrialScreen,
  'more-trial-steps-sources': () =>
    (require('../features/trials/screens/StepsSourcesTrialScreen') as typeof import('../features/trials/screens/StepsSourcesTrialScreen')).StepsSourcesTrialScreen,
  'more-trial-water-scale': () =>
    (require('../features/trials/screens/WaterScaleTrialScreen') as typeof import('../features/trials/screens/WaterScaleTrialScreen')).WaterScaleTrialScreen,
  'more-trial-who-recorded': () =>
    (require('../features/trials/screens/WhoRecordedTrialScreen') as typeof import('../features/trials/screens/WhoRecordedTrialScreen')).WhoRecordedTrialScreen,
  'more-trial-sleep-strip': () =>
    (require('../features/trials/screens/SleepStripTrialScreen') as typeof import('../features/trials/screens/SleepStripTrialScreen')).SleepStripTrialScreen,
  'more-trial-feel-score': () =>
    (require('../features/trials/screens/FeelScoreTrialScreen') as typeof import('../features/trials/screens/FeelScoreTrialScreen')).FeelScoreTrialScreen,
  'more-trial-body-chapters': () =>
    (require('../features/trials/screens/BodyChaptersTrialScreen') as typeof import('../features/trials/screens/BodyChaptersTrialScreen')).BodyChaptersTrialScreen,
  'more-trial-tagged-mornings': () =>
    (require('../features/trials/screens/TaggedMorningsTrialScreen') as typeof import('../features/trials/screens/TaggedMorningsTrialScreen')).TaggedMorningsTrialScreen,
  'more-trial-night-breaks': () =>
    (require('../features/trials/screens/NightBreaksTrialScreen') as typeof import('../features/trials/screens/NightBreaksTrialScreen')).NightBreaksTrialScreen,
  'more-trial-step-calendar': () =>
    (require('../features/trials/screens/StepCalendarTrialScreen') as typeof import('../features/trials/screens/StepCalendarTrialScreen')).StepCalendarTrialScreen,
  'more-trial-wear-gaps': () =>
    (require('../features/trials/screens/WearGapsTrialScreen') as typeof import('../features/trials/screens/WearGapsTrialScreen')).WearGapsTrialScreen,
  'more-trial-who-sees-what': () =>
    (require('../features/trials/screens/WhoSeesWhatTrialScreen') as typeof import('../features/trials/screens/WhoSeesWhatTrialScreen')).WhoSeesWhatTrialScreen,
  'more-trial-program-follow': () =>
    (require('../features/trials/screens/ProgramFollowTrialScreen') as typeof import('../features/trials/screens/ProgramFollowTrialScreen')).ProgramFollowTrialScreen,
  'more-trial-zone-anchors': () =>
    (require('../features/trials/screens/ZoneAnchorsTrialScreen') as typeof import('../features/trials/screens/ZoneAnchorsTrialScreen')).ZoneAnchorsTrialScreen,
  'more-trial-zones-by-day': () =>
    (require('../features/trials/screens/ZonesByDayTrialScreen') as typeof import('../features/trials/screens/ZonesByDayTrialScreen')).ZonesByDayTrialScreen,
  'more-trial-other-cardio': () =>
    (require('../features/trials/screens/OtherCardioTrialScreen') as typeof import('../features/trials/screens/OtherCardioTrialScreen')).OtherCardioTrialScreen,
  'more-trial-run-mileage': () =>
    (require('../features/trials/screens/RunMileageTrialScreen') as typeof import('../features/trials/screens/RunMileageTrialScreen')).RunMileageTrialScreen,
  'more-trial-run-time-climb': () =>
    (require('../features/trials/screens/RunTimeClimbTrialScreen') as typeof import('../features/trials/screens/RunTimeClimbTrialScreen')).RunTimeClimbTrialScreen,
  'more-trial-shoe-mileage': () =>
    (require('../features/trials/screens/ShoeMileageTrialScreen') as typeof import('../features/trials/screens/ShoeMileageTrialScreen')).ShoeMileageTrialScreen,
  'more-trial-crew-totals': () =>
    (require('../features/trials/screens/CrewTotalsTrialScreen') as typeof import('../features/trials/screens/CrewTotalsTrialScreen')).CrewTotalsTrialScreen,
  'more-trial-chasing-trophy': () =>
    (require('../features/trials/screens/ChasingTrophyTrialScreen') as typeof import('../features/trials/screens/ChasingTrophyTrialScreen')).ChasingTrophyTrialScreen,
  'more-trial-weigh-in-rhythm': () =>
    (require('../features/trials/screens/WeighInRhythmTrialScreen') as typeof import('../features/trials/screens/WeighInRhythmTrialScreen')).WeighInRhythmTrialScreen,
  'more-trial-reps-lost': () =>
    (require('../features/trials/screens/RepsLostTrialScreen') as typeof import('../features/trials/screens/RepsLostTrialScreen')).RepsLostTrialScreen,
  'more-trial-volume-records': () =>
    (require('../features/trials/screens/VolumeRecordsTrialScreen') as typeof import('../features/trials/screens/VolumeRecordsTrialScreen')).VolumeRecordsTrialScreen,
  'more-trial-data-coverage': () =>
    (require('../features/trials/screens/DataCoverageTrialScreen') as typeof import('../features/trials/screens/DataCoverageTrialScreen')).DataCoverageTrialScreen,
  'more-trial-eating-window': () =>
    (require('../features/trials/screens/EatingWindowTrialScreen') as typeof import('../features/trials/screens/EatingWindowTrialScreen')).EatingWindowTrialScreen,
  'more-trial-session-time': () =>
    (require('../features/trials/screens/SessionTimeTrialScreen') as typeof import('../features/trials/screens/SessionTimeTrialScreen')).SessionTimeTrialScreen,
  'more-trial-run-pacing': () =>
    (require('../features/trials/screens/RunPacingTrialScreen') as typeof import('../features/trials/screens/RunPacingTrialScreen')).RunPacingTrialScreen,
  'more-trial-together-days': () =>
    (require('../features/trials/screens/TogetherDaysTrialScreen') as typeof import('../features/trials/screens/TogetherDaysTrialScreen')).TogetherDaysTrialScreen,
  'more-trial-sleep-regularity': () =>
    (require('../features/trials/screens/SleepRegularityTrialScreen') as typeof import('../features/trials/screens/SleepRegularityTrialScreen')).SleepRegularityTrialScreen,
  'more-trial-protein': () =>
    (require('../features/trials/screens/ProteinByMealTrialScreen') as typeof import('../features/trials/screens/ProteinByMealTrialScreen')).ProteinByMealTrialScreen,
  'more-trial-month': () =>
    (require('../features/trials/screens/YourMonthTrialScreen') as typeof import('../features/trials/screens/YourMonthTrialScreen')).YourMonthTrialScreen,
  'more-trial-pr-wall': () =>
    (require('../features/trials/screens/FriendPrWallTrialScreen') as typeof import('../features/trials/screens/FriendPrWallTrialScreen')).FriendPrWallTrialScreen,
  'more-trial-friends-week': () =>
    (require('../features/trials/screens/FriendsWeekTrialScreen') as typeof import('../features/trials/screens/FriendsWeekTrialScreen')).FriendsWeekTrialScreen,
  'more-trial-reactions': () =>
    (require('../features/trials/screens/FriendReactionsTrialScreen') as typeof import('../features/trials/screens/FriendReactionsTrialScreen')).FriendReactionsTrialScreen,
  'more-trial-challenges': () =>
    (require('../features/trials/screens/FriendChallengesTrialScreen') as typeof import('../features/trials/screens/FriendChallengesTrialScreen')).FriendChallengesTrialScreen,
  'more-trial-streak-watch': () =>
    (require('../features/trials/screens/StreakWatchTrialScreen') as typeof import('../features/trials/screens/StreakWatchTrialScreen')).StreakWatchTrialScreen,
  'more-trial-collection': () =>
    (require('../features/trials/screens/CollectionCompareTrialScreen') as typeof import('../features/trials/screens/CollectionCompareTrialScreen')).CollectionCompareTrialScreen,
  'more-trial-lifts': () =>
    (require('../features/trials/screens/LiftCompareTrialScreen') as typeof import('../features/trials/screens/LiftCompareTrialScreen')).LiftCompareTrialScreen,
  'more-trial-streaks': () =>
    (require('../features/trials/screens/StreaksTrialScreen') as typeof import('../features/trials/screens/StreaksTrialScreen')).StreaksTrialScreen,
  'more-trial-race-times': () =>
    (require('../features/trials/screens/RaceTimesTrialScreen') as typeof import('../features/trials/screens/RaceTimesTrialScreen')).RaceTimesTrialScreen,
  'more-trial-weekly-reality-check': () =>
    (require('../features/trials/screens/WeeklyRealityCheckTrialScreen') as typeof import('../features/trials/screens/WeeklyRealityCheckTrialScreen')).WeeklyRealityCheckTrialScreen,
  'more-trial-trainer': () =>
    (require('../features/trials/screens/TrainingOthersTrialScreen') as typeof import('../features/trials/screens/TrainingOthersTrialScreen')).TrainingOthersTrialScreen,
};

export function isTrialScreen(screen: string): screen is TrialScreen {
  return Object.prototype.hasOwnProperty.call(TRIAL_SCREEN_LOADERS, screen);
}

const loaded = new Map<string, ComponentType<TrialScreenProps>>();

/** The screen for a Trial id, loaded once on first use. */
export function trialScreenFor(id: TrialScreen): ComponentType<TrialScreenProps> {
  let screen = loaded.get(id);
  if (!screen) {
    screen = TRIAL_SCREEN_LOADERS[id]();
    loaded.set(id, screen);
  }
  return screen;
}
