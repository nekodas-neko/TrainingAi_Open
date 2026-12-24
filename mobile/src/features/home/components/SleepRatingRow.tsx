import { View } from 'react-native';
import { AppText, Icon, Stack } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';

/**
 * Home's saved sleep rating (#4244): the word, the dots and "n/5" in goodness order, and the line
 * that says it is the person's own rating. The readiness card draws it under an energy log, and on
 * its own when only the sleep rating is answered.
 */
export function SleepRatingRow({ feel }: { feel: { label: string; goodness: number } }) {
  const { theme } = useTheme();
  return (
    <Stack gap="xs">
      <Stack direction="row" align="center" justify="space-between">
        <Stack direction="row" align="center">
          <Icon name="moon" color={theme.scores.sleep} />
          <AppText variant="label">{feel.label}</AppText>
        </Stack>
        <Stack direction="row" align="center" gap="xxs">
          {[1, 2, 3, 4, 5].map((dot) => (
            <View
              key={dot}
              style={{
                width: theme.spacing.xs,
                height: theme.spacing.xs,
                borderRadius: theme.radii.pill,
                backgroundColor: dot <= feel.goodness ? theme.colors.brand : theme.colors.border,
              }}
            />
          ))}
          <AppText variant="micro" tone="muted">
            {feel.goodness}/5
          </AppText>
        </Stack>
      </Stack>
      <AppText variant="finePrint" tone="muted">
        Your rating, not a score
      </AppText>
    </Stack>
  );
}
