import { todayInTz } from "@trainingai/shared/date-utils";
import { manualHealthWritePaths } from "./manual-write-paths.ts";

type Resources = {
  invalidate: (paths: string[]) => void;
  clearDraft: (key: string) => Promise<unknown>;
  refreshVisible: () => unknown;
} | null;

/**
 * What the Health store's "a change is confirmed" callback does: expire the views the change feeds,
 * clear today's insight drafts, re-read what is on screen, and ask for the workout catalogue unless
 * the change cannot alter it (`workouts: false`).
 */
export function healthChanged(
  resources: Resources,
  timezone: () => string,
  invalidateWorkouts: () => void,
) {
  return (change?: { workouts: boolean }) => {
    resources?.invalidate(manualHealthWritePaths);
    const day = todayInTz(timezone());
    for (const section of ["sleep", "readiness", "activity", "heart-rate"]) {
      void resources
        ?.clearDraft(`health-insight:${section}:${day}`)
        .catch(() => {});
    }
    void resources?.refreshVisible();
    if (change?.workouts !== false) {
      invalidateWorkouts();
    }
  };
}
