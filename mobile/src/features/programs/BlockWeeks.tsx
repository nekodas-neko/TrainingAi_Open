import { View } from 'react-native';
import { phaseLongLabel } from '@trainingai/shared/ai-periodization/status-labels';
import { plural } from '@trainingai/shared/format/plural';
import { AppText, Card, Stack } from '../../shared/ui';
import { useTheme } from '../../shared/theme/ThemeProvider';
import { blockPhases } from './builder-model';

/** How a block's weeks are shared between its phases, drawn to scale (#5365). */
export function BlockWeeks({ weeks }: { weeks: number | null }) {
  const { theme } = useTheme();
  const { total, phases } = blockPhases(weeks);
  return (
    <Card>
      <AppText variant="eyebrow" tone="muted">
        {weeks === null ? `Up to ${total} weeks` : `Your ${total} weeks`}
      </AppText>
      <View style={{ flexDirection: 'row', gap: theme.spacing.xxs }}>
        {phases.map(({ phase, weeks }) => (
          <View
            key={phase}
            style={{
              flex: weeks,
              height: theme.spacing.md,
              borderRadius: theme.radii.pill,
              backgroundColor: theme.training.phases[phase],
            }}
          />
        ))}
      </View>
      <Stack direction="row" gap="sm">
        {phases.map(({ phase, weeks }) => (
          <View key={phase} accessible style={{ flex: 1, minWidth: 0 }}>
            <AppText variant="label">{plural(weeks, 'week', 'weeks')}</AppText>
            <AppText variant="caption" tone="muted">
              {phaseLongLabel(phase)}
            </AppText>
          </View>
        ))}
      </Stack>
    </Card>
  );
}
