import { usePagerMotion } from '../../../shared/ui/usePagerMotion';
import { useCallback, useEffect, useRef, useState, memo } from 'react';
import { View } from 'react-native';
import {
  AppButton,
  Carousel,
  IconButton,
  PageLayout,
  SegmentedControl,
  StateCard,
  TabPanel,
  StatusIndicator,
  Sheet,
  AppText,
} from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutResources } from '../../workouts/data/WorkoutDataProvider';
import { useHealthData } from '../data/HealthDataProvider';
import { BodyPanel } from '../components/BodyPanel';
import { TrainingPanel } from '../components/TrainingPanel';
import { ProgressPanel } from '../components/ProgressPanel';
import type { HealthDetail } from './HealthDetailScreen';
import { HealthViewPlaceholder, HealthViewReady } from '../components/HealthViewReady';
import { preloadHealthView, pullHealth } from '../data/pull-refresh';
import { HealthSyncNotice } from '../components/HealthSyncNotice';
import { SleepNight } from '../components/SleepNight';
import { SignInCard } from '../../account/components/SignIn';

const panels = [
  { id: 'body', label: 'Body' },
  { id: 'training', label: 'Training' },
  { id: 'progress', label: 'Progress' },
] as const;
export type HealthPanel = (typeof panels)[number]['id'];
function HealthScreenImpl({
  openDetail,
  openPlanProgress,
  openDevices,
  openPrograms,
  openAccount,
  panel,
  onPanelChange,
  openDay,
  openWeek,
  sleepRequest,
}: {
  openDetail: (detail: HealthDetail) => void;
  openPlanProgress: () => void;
  openDevices: () => void;
  openPrograms: () => void;
  openAccount: () => void;
  panel?: HealthPanel;
  onPanelChange?: (panel: HealthPanel) => void;
  openDay: (date: string) => void;
  openWeek: (week: string) => void;
  sleepRequest?: { date: string; count: number };
}) {
  const { theme } = useTheme();
  const motion = usePagerMotion();
  const health = useHealthData();
  const resources = useWorkoutResources();
  const [localTab, setTab] = useState<HealthPanel>('training');
  const [sleepDate, setSleepDate] = useState<string | null>(null);
  // Health sits in a RetainedView, and a hidden <Activity> re-runs its effects each time it is shown
  // again, so a bare [sleepRequest] effect reopened the sheet on every return to the tab (#3703).
  // Each request is honoured once, by its count, as NutritionScreen does with its requests.
  const handledSleep = useRef(0);
  useEffect(() => {
    if (sleepRequest && sleepRequest.count > handledSleep.current) {
      handledSleep.current = sleepRequest.count;
      setSleepDate(sleepRequest.date);
    }
  }, [sleepRequest]);
  const tab = panel ?? localTab;
  const [visited, setVisited] = useState<Set<HealthPanel>>(() => new Set([tab]));
  function select(panel: HealthPanel) {
    motion.moveTo(panels.findIndex((entry) => entry.id === panel));
    setTab(panel);
    onPanelChange?.(panel);
    setVisited((old) => new Set([...old, panel]));
  }
  useEffect(() => {
    setVisited((old) => (old.has(tab) ? old : new Set([...old, tab])));
  }, [tab]);
  useEffect(() => {
    void health.store?.refresh();
  }, [health.store, health.today]);
  // A neighbour panel is mounted when the swipe settles (onSelect), not on the first moving frame:
  // building it mid-gesture dropped frames. Its reads start on approach, once per panel and day.
  const preloaded = useRef(new Set<string>());
  const { today } = health;
  const approach = useCallback(
    (id: string) => preloadHealthView(resources, id as HealthPanel, today, preloaded.current),
    [resources, today],
  );
  function refresh() {
    health.refresh();
    void pullHealth(resources);
  }
  return (
    <PageLayout
      fillBottom
      title="Health"
      subtitle="Body & training"
      actions={
        <>
          <HealthSyncNotice inline />
          <StatusIndicator
            label="Health records"
            busy={!health.ready}
            error={health.bodyError ?? health.sleepError ?? health.error}
            onRetry={health.refresh}
          />
          <IconButton
            icon="refresh"
            label="Refresh Health"
            busy={health.refreshing}
            onPress={refresh}
          />
        </>
      }
    >
      <View style={{ paddingHorizontal: theme.spacing.lg }}>
        <SegmentedControl
          appearance="tabs"
          label="Health views"
          options={panels.map((panel) => ({ value: panel.id, label: panel.label }))}
          value={tab}
          onChange={select}
        />
      </View>
      {!health.connected || health.denied ? (
        <View style={{ paddingHorizontal: theme.spacing.lg }}>
          <SignInCard
            otherwise={
              <>
                <StateCard
                  title="Connect your account"
                  message={health.error ?? 'Sign in to load your health records.'}
                />
                <AppButton title="Sign in" onPress={openAccount} />
              </>
            }
          />
        </View>
      ) : (
        <Carousel
          items={panels}
          lazy
          motion={motion}
          onApproach={approach}
          selectedId={tab}
          onSelect={(id) => {
            setTab(id as HealthPanel);
            onPanelChange?.(id as HealthPanel);
            setVisited((old) =>
              old.has(id as HealthPanel) ? old : new Set([...old, id as HealthPanel]),
            );
          }}
          showDots={false}
          label={(panel) => panel.label}
          renderItem={(panel) => (
            <TabPanel refreshing={health.refreshing} onRefresh={refresh}>
              {!visited.has(panel.id) ? (
                <HealthViewPlaceholder view={panel.id} />
              ) : (
                <HealthViewReady view={panel.id}>
                  {panel.id === 'body' ? (
                    <BodyPanel openDetail={openDetail} openPlanProgress={openPlanProgress} openDevices={openDevices} />
                  ) : panel.id === 'training' ? (
                    <TrainingPanel
                      openPrograms={openPrograms}
                      openDay={openDay}
                      openWeek={openWeek}
                    />
                  ) : (
                    <ProgressPanel />
                  )}
                </HealthViewReady>
              )}
            </TabPanel>
          )}
        />
      )}
      {sleepDate && (
        <Sheet visible fullHeight title="Sleep" onClose={() => setSleepDate(null)}>
          {health.sleep.some((night) => night.date === sleepDate) ? (
            <SleepNight night={health.sleep.find((night) => night.date === sleepDate)!} />
          ) : (
            <AppText tone="muted">No saved sleep reading for {sleepDate}.</AppText>
          )}
        </Sheet>
      )}
    </PageLayout>
  );
}
/** The shell hands it identical props on most renders, so it skips them (#4708). */
export const HealthScreen = memo(HealthScreenImpl);
