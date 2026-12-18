import { todayInTz } from '@trainingai/shared/date-utils';
import { AppText, PageLayout, Skeleton, Stack } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { TrialOff } from '../components/TrialOff';
import { useTrialGate } from '../data/useTrials';

/**
 * Trial: pick a video of one set and have the phone count its reps (#4893). It reads only what the person
 * picks, keeps nothing, and sends nothing: the video stays on the phone.
 */
export function RepCheckTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const gate = useTrialGate('rep-check', todayInTz(timezone));
  return (
    <PageLayout title="Rep check" subtitle="Trial · workouts · stays on this phone" onBack={onBack}>
      <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
        {gate === 'off' ? (
          <TrialOff />
        ) : gate !== 'on' ? (
          <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
        ) : (
          <AppText>Film one set side-on, then pick the clip here.</AppText>
        )}
      </Stack>
    </PageLayout>
  );
}
