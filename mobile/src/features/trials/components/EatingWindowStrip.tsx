import { View } from 'react-native';
import { formatMinutesOfDay } from '@trainingai/shared/date-utils';
import { AppText, Card, Stack } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { dayLabel, type WindowDay } from '../data/eating-window';

const DAY_MIN = 1440;

/**
 * A strip of the days' eating windows (#4767): one thin row a day on a midnight-to-midnight track, the filled part from
 * the first food to the last. Every bar is one colour and the scale is the day, so a bar's length is its gap and
 * no bar is shaded differently from another. Each row is its own TalkBack stop that reads the day, the two times, the gap and
 * the meal count; the track is not otherwise read.
 */
export function EatingWindowStrip({ days }: { days: readonly WindowDay[] }) {
  const { theme } = useTheme();
  const bar = theme.spacing.sm;
  return (
    <Card>
      <AppText variant="heading">Each day’s window</AppText>
      <AppText variant="caption" tone="muted">{`Midnight to midnight, ${days.length === 1 ? '1 day' : `${days.length} days`}`}</AppText>
      <Stack gap="xs">
        {days.map((d) => (
          <View
            key={d.date}
            accessible
            accessibilityLabel={dayLabel(d)}
            style={{ height: bar, borderRadius: theme.radii.pill, backgroundColor: theme.colors.track, overflow: 'hidden' }}
          >
            <View
              style={{
                position: 'absolute',
                top: 0,
                bottom: 0,
                left: `${(d.firstMin / DAY_MIN) * 100}%`,
                width: `${(Math.max(d.lastMin - d.firstMin, 1) / DAY_MIN) * 100}%`,
                borderRadius: theme.radii.pill,
                backgroundColor: theme.colors.brand,
              }}
            />
          </View>
        ))}
      </Stack>
      <Stack direction="row" justify="space-between" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {[0, DAY_MIN / 2, DAY_MIN].map((minute, i) => (
          <AppText key={i} variant="caption" tone="muted">{formatMinutesOfDay(minute)}</AppText>
        ))}
      </Stack>
    </Card>
  );
}
