import { AppText, Stack } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import type { StripBar } from '../data/sleep-strip';

/**
 * One night on the strip: its words, and a thin bar on the shared 6 pm to midday track. One TalkBack stop that reads
 * the night's words; the bar is only a picture of them, so it is hidden from TalkBack.
 */
export function SleepStripRow({ bar }: { bar: StripBar }) {
  return (
    <Stack accessible accessibilityLabel={bar.label} gap="xs">
      <AppText variant="caption" tone="muted">
        {bar.label}
      </AppText>
      <SleepTrack bar={bar} />
    </Stack>
  );
}

/** The bar on its track: a picture of the night's words, so TalkBack does not read it. */
export function SleepTrack({ bar }: { bar: StripBar }) {
  const { theme } = useTheme();
  return (
    <Stack
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={{ height: theme.spacing.xs, borderRadius: theme.radii.small, backgroundColor: theme.colors.border }}
    >
      <Stack
        style={{
          position: 'absolute',
          height: theme.spacing.xs,
          borderRadius: theme.radii.small,
          left: `${(bar.left * 100).toFixed(2)}%` as `${number}%`,
          width: `${(bar.width * 100).toFixed(2)}%` as `${number}%`,
          backgroundColor: theme.colors.brand,
        }}
      />
    </Stack>
  );
}
