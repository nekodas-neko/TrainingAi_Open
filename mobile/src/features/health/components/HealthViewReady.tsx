import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type PropsWithChildren,
} from 'react';
import { Card, Skeleton, Stack } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutResources } from '../../workouts/data/WorkoutDataProvider';
import type { ResourceSpec } from '../../workouts/data/WorkoutResources';
import { useHealthBody, useHealthClock, useHealthSelector } from '../data/HealthDataProvider';
import { useAppleSleep } from '../HealthProvider';
import { healthViewSpecs, type HealthView } from '../data/pull-refresh';

const noSubscribe = () => () => {};
export function HealthViewReady({
  view,
  requests,
  children,
}: PropsWithChildren<{
  view: HealthView;
  requests?: readonly ResourceSpec<unknown>[];
}>) {
  // Only the fields the gate reads, so a sync or refresh publish does not render it (#4790).
  const { today, store } = useHealthClock();
  const body = useHealthBody();
  const apple = useAppleSleep();
  const connected = !!store;
  const denied = useHealthSelector((state) => state.denied);
  const error = useHealthSelector((state) => state.error);
  const ready = useHealthSelector((state) => state.ready);
  const bodyError = useHealthSelector((state) => state.bodyError);
  const sleepError = useHealthSelector((state) => state.sleepError);
  const sleepRead = useHealthSelector((state) => state.sleep !== null);
  const hasSleepRecords = sleepRead || apple.ready;
  const resources = useWorkoutResources();
  const [opened, setOpened] = useState(false);
  // `requests` is usually a new array each render; the specs rebuild only when its contents change.
  const requestsKey = JSON.stringify(requests?.map((spec) => [spec.path, spec.query, spec.partition]));
  const stableRequests = useRef({ key: requestsKey, value: requests });
  if (stableRequests.current.key !== requestsKey) {
    stableRequests.current = { key: requestsKey, value: requests };
  }
  const requested = stableRequests.current.value;
  const specs = useMemo<readonly ResourceSpec<unknown>[]>(() => {
    if (requested) {
      return requested;
    }
    return healthViewSpecs(view, today);
  }, [
    view,
    today,
    requested,
  ]);
  useEffect(() => {
    if (opened) {
      return;
    }
    // Reading them for the first paint counts as watching them, so a change while the placeholder
    // shows still refreshes them (#4427).
    const releases = specs.map((spec) => resources?.watch(spec));
    for (const spec of specs) {
      void resources?.load(spec);
    }
    return () => releases.forEach((release) => release?.());
  }, [resources, specs, opened]);
  const settled = useSyncExternalStore(
    resources?.subscribe ?? noSubscribe,
    () =>
      !resources ||
      specs.every((spec) => {
        const state = resources.state(spec);
        return state.data !== null || (!state.loading && state.error !== null);
      }),
    () => false,
  );
  const recordsReady =
    !['body', 'progress', 'sleep'].includes(view) ||
    !connected ||
    denied ||
    !!error ||
    (ready
      ? (view === 'sleep' || body !== null || !!bodyError) &&
        (view === 'progress' || hasSleepRecords || !!sleepError)
      : !!error);
  const open = settled && recordsReady;
  useEffect(() => {
    if (open) {
      setOpened(true);
    }
  }, [open]);
  if (opened || open) {
    return children;
  }
  return <HealthViewPlaceholder view={view} />;
}

/**
 * The first-paint cards. Also shown in a panel the person is swiping towards before it has been
 * built (#4790): the panel itself mounts when the swipe settles, as before it showed these cards.
 */
export function HealthViewPlaceholder({ view }: { view: HealthView }) {
  const { theme } = useTheme();
  return (
    <Stack
      gap="lg"
      testID="first-paint-placeholder"
      accessibilityLabel={`Loading ${view} view`}
      accessibilityState={{ busy: true }}
    >
      {[0, 1, 2].map((index) => (
        <Card key={index}>
          <Skeleton style={{ width: '45%', height: theme.typography.label.lineHeight }} />
          <Skeleton
            style={{
              height:
                index === 0 && view === 'body'
                  ? theme.sizes.chartHeight * 3
                  : theme.sizes.chartHeight,
            }}
          />
          <Skeleton style={{ width: '70%', height: theme.typography.caption.lineHeight }} />
        </Card>
      ))}
    </Stack>
  );
}
