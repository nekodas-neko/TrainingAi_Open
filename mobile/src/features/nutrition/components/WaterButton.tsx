import { AppText, Card, Icon } from '../../../shared/ui';
import { TouchSurface } from '../../../shared/ui/TouchSurface';
import { useTheme } from '../../../shared/theme/ThemeProvider';

/** Beside "Log food": the day's water, and the way to add to it (#4146). It keeps its own width, so
 *  the amount stays whole on one line and "Log food" takes what is left. */
export function WaterButton({ amount, onPress }: { amount: string | null; onPress: () => void }) {
  const { theme } = useTheme();
  return (
    <TouchSurface accessibilityRole="button" accessibilityLabel={amount ? `Water, ${amount}` : 'Water'} onPress={onPress}>
      <Card
        style={{
          minHeight: theme.sizes.button,
          flexDirection: 'row',
          alignItems: 'center',
          paddingHorizontal: theme.spacing.md,
          paddingVertical: theme.spacing.sm,
          gap: theme.spacing.sm,
        }}
      >
        <Icon name="water" tone="muted" size={theme.sizes.iconCompact} />
        <AppText variant="subheading" numberOfLines={1}>
          {amount ?? 'Water'}
        </AppText>
        <Icon name="plus" tone="muted" size={theme.sizes.iconCompact} />
      </Card>
    </TouchSurface>
  );
}
