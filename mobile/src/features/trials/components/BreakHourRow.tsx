import { AppText, Stack } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { hourLabel, hourName, hourText, type BreakHour } from '../data/night-breaks';
import { spokenRow } from '../data/spoken';

/**
 * One hour after falling asleep: its name, a bar as long as its awake minutes against the busiest hour, and the figure in
 * words. One TalkBack stop that reads the hour and the figure; the bar is only a picture of the figure beside it.
 */
export function BreakHourRow({ hour, most }: { hour: BreakHour; most: number }) {
  const { theme } = useTheme();
  const share = most > 0 ? hour.minutes / most : 0;
  return (
    <Stack accessible accessibilityLabel={spokenRow(hourLabel(hour), hourText(hour))} gap="xs">
      <Stack direction="row" justify="space-between">
        <AppText variant="label">{hourName(hour.hour)}</AppText>
        <AppText variant="caption" tone="muted" style={{ fontVariant: ['tabular-nums'] }}>
          {hourText(hour)}
        </AppText>
      </Stack>
      <Stack importantForAccessibility="no-hide-descendants" accessibilityElementsHidden style={{ height: theme.spacing.xs, borderRadius: theme.radii.small, backgroundColor: theme.colors.border }}>
        <Stack style={{ height: theme.spacing.xs, borderRadius: theme.radii.small, width: `${Math.round(share * 100)}%`, backgroundColor: theme.colors.brand }} />
      </Stack>
    </Stack>
  );
}
