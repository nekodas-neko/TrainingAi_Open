import { View } from 'react-native';
import { AppText } from '../../../shared/ui/AppText';
import { Stack } from '../../../shared/ui/Stack';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import type { SleepStage } from '@trainingai/shared/health/hypnogram';

/** The stage names in the muted tone, each after a dot of its colour (the same key Home draws). */
export function SleepStageKey({ stages }: { stages: SleepStage[] }) {
  const { theme } = useTheme();
  return (
    <Stack direction="row" wrap gap="md">
      {stages.map((stage) => (
        <Stack key={stage} direction="row" align="center" gap="xs">
          <View
            style={{
              width: theme.sizes.legendDot,
              height: theme.sizes.legendDot,
              borderRadius: theme.radii.pill,
              backgroundColor: theme.sleepStages[stage],
            }}
          />
          <AppText variant="micro" tone="muted">
            {stage.toUpperCase()}
          </AppText>
        </Stack>
      ))}
    </Stack>
  );
}
