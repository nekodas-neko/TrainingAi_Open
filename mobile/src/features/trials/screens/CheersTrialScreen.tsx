import { useRef, useState } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import { Card, PageLayout, SegmentedControl, Skeleton, Stack, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { CheerTab } from '../components/CheerTab';
import { ReadFailedCard } from '../components/ReadFailedCard';
import { RecordsTab } from '../components/RecordsTab';
import { TrialOff } from '../components/TrialOff';
import { YourCheersTab } from '../components/YourCheersTab';
import { useTrialGateWithRetry } from '../data/useTrials';

type Tab = 'cheer' | 'records' | 'yours';

/**
 * Trial: cheers in one place (#4612): what is waiting for one from you, your friends' records, and who cheered
 * you. Only the open tab reads.
 */
export function CheersTrialScreen({ onBack, openProfile, tab: asked = null }: { onBack: () => void; openProfile: (id: string) => void; tab?: string | null }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const { gate, retry } = useTrialGateWithRetry('cheers', today);
  const [tab, setTab] = useState<Tab>(asked === 'records' || asked === 'yours' ? asked : 'cheer');
  const [refreshToken, setRefreshToken] = useState(0);
  // Known once the first tab has read; never a number that was not counted.
  const [waiting, setWaiting] = useState<number | null>(null);
  const openedAt = useRef<string | null | undefined>(undefined);
  const tabs: { label: string; value: Tab }[] = [
    { label: waiting ? `To cheer (${waiting})` : 'To cheer', value: 'cheer' },
    { label: 'Records', value: 'records' },
    { label: 'Yours', value: 'yours' },
  ];
  return (
    <PageLayout title="Cheers" subtitle="Trial · friends" onBack={onBack}>
      <TabPanel refreshing={false} onRefresh={gate === 'on' ? () => setRefreshToken((n) => n + 1) : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {gate === 'off' ? (
            <TrialOff />
          ) : gate === 'failed' ? (
            <ReadFailedCard title="Couldn’t load your cheers" onRetry={retry} />
          ) : gate !== 'on' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : (
            <>
              <SegmentedControl label="Cheers" value={tab} options={tabs} onChange={setTab} />
              <Stack key={tab} gap="lg">
                {tab === 'cheer' ? (
                  <CheerTab today={today} timezone={timezone} refreshToken={refreshToken} onCount={setWaiting} />
                ) : tab === 'records' ? (
                  <RecordsTab openProfile={openProfile} refreshToken={refreshToken} />
                ) : (
                  <YourCheersTab openedAt={openedAt} refreshToken={refreshToken} />
                )}
              </Stack>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
