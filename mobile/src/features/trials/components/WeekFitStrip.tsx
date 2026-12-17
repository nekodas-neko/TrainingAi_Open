import { View } from 'react-native';
import { AppText, Stack } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import type { FitCell } from '../data/week-fit';

/**
 * The 7-day strip of Week fit (#4852): each weekday with a filled dot when the program schedules it and a ring when it
 * does not, and under it how many of the 4 weeks you trained on it. The strip is not read cell by cell: the row it sits
 * in carries the whole comparison as one TalkBack stop, so the cells are hidden from it.
 */
export function WeekFitStrip({ cells, counted }: { cells: readonly FitCell[]; counted: boolean }) {
  const { theme } = useTheme();
  const dot = theme.spacing.md;
  return (
    <Stack direction="row" justify="space-between" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      {cells.map((cell) => (
        <Stack key={cell.day} gap="xs" align="center" style={{ flex: 1 }}>
          <AppText variant="caption" tone="muted">{cell.day}</AppText>
          <View
            style={{
              width: dot,
              height: dot,
              borderRadius: theme.radii.pill,
              borderWidth: 2,
              borderColor: cell.scheduled ? theme.colors.brand : theme.colors.border,
              backgroundColor: cell.scheduled ? theme.colors.brand : 'transparent',
            }}
          />
          <AppText variant="caption" style={{ fontVariant: ['tabular-nums'] }}>{counted ? String(cell.weeks) : '–'}</AppText>
        </Stack>
      ))}
    </Stack>
  );
}
