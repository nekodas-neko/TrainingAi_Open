import { useEffect } from 'react';
import { startupTimings } from '../core/reporting/index.ts';
import { useHealthSelector } from '../features/health/data/HealthDataProvider';
import { useAppleSleep } from '../features/health/HealthProvider';
import { useHomeState } from '../features/home/data/HomeProvider';
import { useWorkoutContext } from '../features/workouts/WorkoutProvider';
import { startupTabStates } from './startup-tab-states';

/** Start-up timings (#3774): the first screen, and when each main tab first has its data. */
export function StartupTimingMarks() {
  const home = useHomeState();
  const apple = useAppleSleep();
  const healthReady = useHealthSelector((state) => state.ready);
  const hasBody = useHealthSelector(
    (state) =>
      !state.denied &&
      (state.body !== null || state.operations.some((op) => op.domain === 'body_metrics')),
  );
  const hasSleep = useHealthSelector((state) => state.sleep !== null) || apple.ready;
  const workout = useWorkoutContext();
  useEffect(() => {
    startupTimings.mark('start', true);
  }, []);
  const tabs = startupTabStates({
    homeReady: home.ready,
    healthReady,
    body: hasBody,
    sleep: hasSleep,
    catalogReady: workout.cacheReady,
    catalog: workout.catalog !== null,
  });
  useEffect(() => {
    for (const tab of tabs) startupTimings.observe(tab.mark, tab.ready, tab.hasData);
  });
  return null;
}
