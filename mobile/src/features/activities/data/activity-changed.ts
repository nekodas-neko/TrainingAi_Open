import { healthReadPaths } from "../../../core/sync/health-invalidation.ts";

type Resources = {
  invalidate: (paths: string[]) => void;
  refreshVisible: () => unknown;
} | null;

/** The views a saved or uploaded activity expires, and the workout catalogue (the week and calendar). */
export function activityChanged(
  resources: Resources,
  invalidateWorkouts: () => void,
) {
  return () => {
    resources?.invalidate([
      ...healthReadPaths,
      "/api/day-log",
      "/api/calendar-data",
      "/api/streak-data",
      "/api/cardio-week",
      "/api/cardio-trends",
      "/api/running-plan",
      "/api/fitness-tests",
      "/api/running-bests",
      "/api/running-plan/run-type-stats",
      "/api/guided-walk/segment-stats",
      "/api/activity-detection/walks",
    ]);
    void resources?.refreshVisible();
    invalidateWorkouts();
  };
}
