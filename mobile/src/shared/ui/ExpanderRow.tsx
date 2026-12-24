import { AppText } from './AppText';
import { DisclosureIcon } from './DisclosureIcon';
import { Pressable } from './Pressable';
import { useTheme } from '../theme/ThemeProvider';

/**
 * The face of a control that opens more on the same screen: its words at the left and a chevron
 * that turns when it is open (#4349 choice 1). `DisclosureIcon` respects reduced motion.
 */
export function ExpanderRow({
  title,
  expanded,
  onPress,
  accessibilityLabel = title,
  disabled = false,
}: {
  title: string;
  expanded: boolean;
  onPress: () => void;
  accessibilityLabel?: string;
  disabled?: boolean;
}) {
  const { theme } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ expanded, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        alignSelf: 'stretch',
        minHeight: theme.sizes.button,
        flexDirection: 'row',
        alignItems: 'center',
        gap: theme.spacing.md,
        paddingVertical: theme.spacing.md,
      }}
    >
      <AppText
        variant="button"
        tone="brand"
        style={[{ flex: 1, minWidth: 0 }, disabled ? { color: theme.colors.disabled } : null]}
      >
        {title}
      </AppText>
      <DisclosureIcon expanded={expanded} tone="brand" />
    </Pressable>
  );
}
