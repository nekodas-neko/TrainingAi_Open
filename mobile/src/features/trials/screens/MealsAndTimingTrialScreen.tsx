import { useState } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import { Card, PageLayout, SegmentedControl, Skeleton, Stack, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { useMealDayTab } from '../components/MealDayTab';
import { useMealSlotsTab } from '../components/MealSlotsTab';
import { useMealTrainingTab } from '../components/MealTrainingTab';
import { ReadFailedCard } from '../components/ReadFailedCard';
import { TrialOff } from '../components/TrialOff';
import { countedReadSpec } from '../data/shared-reads';
import { useTrialResource } from '../data/useTrialResource';
import { useTrialGateWithRetry } from '../data/useTrials';

const TABS = [
  { label: 'Meals', value: 'meals' as const },
  { label: 'The day', value: 'day' as const },
  { label: 'Training', value: 'training' as const },
];

/**
 * Trial: what is in each meal, when you first and last eat, and how food sits around training. Each tab has its own
 * reads and only the open one reads; all three share the page, so switching tabs remounts neither it nor the control.
 * The counted days serve two tabs and are read here once: a second, closed reader of the same entry would mark it
 * phone-only, and a resume or a retry would then skip it.
 */
export function MealsAndTimingTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const { gate, retry } = useTrialGateWithRetry('meals-and-timing', today);
  const [tab, setTab] = useState<(typeof TABS)[number]['value']>('meals');
  const only = (wanted: typeof tab) => (tab === wanted ? gate : 'loading');
  const counted = useTrialResource(countedReadSpec(today), tab === 'meals' ? 'loading' : gate);
  const tabs = { meals: useMealSlotsTab(only('meals')), day: useMealDayTab(only('day'), counted), training: useMealTrainingTab(only('training'), counted) };
  if (gate !== 'on')
    return (
      <PageLayout title="Meals and timing" subtitle="Trial" onBack={onBack}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {gate === 'off' ? (
            <TrialOff />
          ) : gate === 'failed' ? (
            <ReadFailedCard failure={null} title="Couldn’t load your meals" onRetry={retry} />
          ) : (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          )}
        </Stack>
      </PageLayout>
    );
  const open = tabs[tab];
  return (
    <PageLayout
      title="Meals and timing"
      subtitle={open.subtitle}
      onBack={onBack}
      actions={<StatusIndicator label="Meals and timing" busy={open.busy} error={open.error} onRetry={open.refresh} />}
    >
      <TabPanel refreshing={open.refreshing} onRefresh={open.refresh}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          <SegmentedControl label="What about your meals" value={tab} options={TABS} onChange={setTab} />
          <Stack key={tab} gap="lg">
            {open.body()}
          </Stack>
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
