import { useState } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import { Card, PageLayout, SegmentedControl, Skeleton, Stack, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { ReadFailedCard } from '../components/ReadFailedCard';
import { TrialOff } from '../components/TrialOff';
import { useZoneSourcesTab } from '../components/useZoneSourcesTab';
import { useZonesByDayTab } from '../components/useZonesByDayTab';
import { useTrialGateWithRetry } from '../data/useTrials';

const TABS = [
  { label: 'By day', value: 'day' as const },
  { label: 'Where they come from', value: 'from' as const },
];

/**
 * Trial: your heart-rate zone minutes by kind of day, and the readings the zones are built on. Each tab has its own
 * reads and only the open one reads. Read-only; nothing here changes a zone.
 */
export function ZonesTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const { gate, retry } = useTrialGateWithRetry('zones', today);
  const [tab, setTab] = useState<(typeof TABS)[number]['value']>('day');
  const only = (wanted: typeof tab) => (tab === wanted ? gate : 'loading');
  const tabs = { day: useZonesByDayTab(only('day'), today), from: useZoneSourcesTab(only('from'), today) };
  if (gate !== 'on')
    return (
      <PageLayout title="Zones" subtitle="Trial" onBack={onBack}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {gate === 'off' ? (
            <TrialOff />
          ) : gate === 'failed' ? (
            <ReadFailedCard failure={null} title="Couldn’t load your zones" onRetry={retry} />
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
      title="Zones"
      subtitle={open.subtitle}
      onBack={onBack}
      actions={<StatusIndicator label="Zones" busy={open.busy} error={open.error} onRetry={open.refresh} />}
    >
      <TabPanel refreshing={open.refreshing} onRefresh={open.refresh}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          <SegmentedControl label="What about your zones" value={tab} options={TABS} onChange={setTab} />
          <Stack key={tab} gap="lg">
            {open.body()}
          </Stack>
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
