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
import { useCheerBatch } from '../data/useCheerQueue';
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
  const sending = useCheerBatch(gate);
  const [exercise, setExercise] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>(asked === 'records' || asked === 'yours' ? asked : 'cheer');
  const [refreshToken, setRefreshToken] = useState(0);
  // Known once the first tab has read; never a number that was not counted.
  const [listed, setListed] = useState<readonly string[] | null>(null);
  const waiting = listed?.filter((key) => !sending.sent.has(key)).length;
  const openedAt = useRef<string | null | undefined>(undefined);
  // The open tab holds the reads, so it says when they are being asked again.
  const [refreshing, setRefreshing] = useState(false);
  const tabs: { label: string; value: Tab }[] = [
    { label: waiting ? `To cheer (${waiting})` : 'To cheer', value: 'cheer' },
    { label: 'Records', value: 'records' },
    { label: 'Yours', value: 'yours' },
  ];
  return (
    <PageLayout title="Cheers" subtitle="Trial · friends" onBack={onBack}>
      <TabPanel refreshing={refreshing} onRefresh={gate === 'on' ? () => setRefreshToken((n) => n + 1) : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {gate === 'off' ? (
            <TrialOff />
          ) : gate === 'failed' ? (
            <ReadFailedCard failure={null} title="Couldn’t load your cheers" onRetry={retry} />
          ) : gate !== 'on' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : (
            <>
              <SegmentedControl label="Cheers" value={tab} options={tabs} onChange={setTab} />
              <Stack key={tab} gap="lg">
                {tab === 'cheer' ? (
                  <CheerTab today={today} timezone={timezone} refreshToken={refreshToken} onWaiting={setListed} onRefreshing={setRefreshing} sending={sending} />
                ) : tab === 'records' ? (
                  <RecordsTab openProfile={openProfile} refreshToken={refreshToken} onRefreshing={setRefreshing} exercise={exercise} onExercise={setExercise} />
                ) : (
                  <YourCheersTab openedAt={openedAt} refreshToken={refreshToken} onRefreshing={setRefreshing} />
                )}
              </Stack>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
