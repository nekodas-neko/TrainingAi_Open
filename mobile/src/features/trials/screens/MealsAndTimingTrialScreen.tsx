import { useState } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import { Card, PageLayout, SegmentedControl, Skeleton, Stack } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { MealDayTab } from '../components/MealDayTab';
import { MealSlotsTab } from '../components/MealSlotsTab';
import { MealTrainingTab } from '../components/MealTrainingTab';
import { TrialOff } from '../components/TrialOff';
import { useTrialGate } from '../data/useTrials';

const TABS = [
  { label: 'Meals', value: 'meals' as const },
  { label: 'The day', value: 'day' as const },
  { label: 'Training', value: 'training' as const },
];
const PANELS = { meals: MealSlotsTab, day: MealDayTab, training: MealTrainingTab };

/**
 * Trial: what is in each meal, when you first and last eat, and how food sits around training. Each tab is its own
 * panel with its own reads, so only the open one reads.
 */
export function MealsAndTimingTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const gate = useTrialGate('meals-and-timing', todayInTz(timezone));
  const [tab, setTab] = useState<keyof typeof PANELS>('meals');
  if (gate !== 'on')
    return (
      <PageLayout title="Meals and timing" subtitle="Trial" onBack={onBack}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {gate === 'off' ? (
            <TrialOff />
          ) : (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          )}
        </Stack>
      </PageLayout>
    );
  const Panel = PANELS[tab];
  return <Panel key={tab} onBack={onBack} tabs={<SegmentedControl label="What about your meals" value={tab} options={TABS} onChange={setTab} />} />;
}
