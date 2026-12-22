import { feedback } from '../../integrations/feedback/haptics';
import { Pressable, ScrollView } from 'react-native';
import { AppText } from './AppText';
import { Stack } from './Stack';
import { useTheme } from '../theme/ThemeProvider';
export function ChipPicker<T extends string | number>({
  label,
  value,
  options,
  onChange,
  disabled = false,
  horizontal = false,
  showLabel = true,
  solid = false,
  clearable = false,
}: {
  label: string;
  value: T | null;
  /** `accessibilityLabel` is the spoken name when the visible text alone is ambiguous ("Keep" on 20 cards). */
  options: readonly { label: string; value: T; accessibilityLabel?: string; accessibilityHint?: string }[];
  onChange: (value: T | null) => void;
  disabled?: boolean;
  horizontal?: boolean;
  showLabel?: boolean;
  /** The chosen chip is filled with the brand colour (the current app's view pills), not tinted. */
  solid?: boolean;
  /** A second tap on the chosen chip clears it, and the chip says so. Only for callers whose
   *  `onChange(null)` really clears something; elsewhere the hint would be false. */
  clearable?: boolean;
}) {
  const { theme } = useTheme();
  const choices = (
    <Stack direction="row" wrap={!horizontal} accessibilityLabel={label}>
      {options.map((option) => (
        <Pressable
          key={option.value}
          disabled={disabled}
          accessibilityRole="button"
          accessibilityState={{ selected: value === option.value, disabled }}
          accessibilityLabel={option.accessibilityLabel ?? option.label}
          accessibilityHint={
            [option.accessibilityHint, clearable && value === option.value ? 'Double tap again to clear' : undefined]
              .filter(Boolean)
              .join('. ') || undefined
          }
          onPress={() => {
            feedback();
            onChange(value === option.value ? null : option.value);
          }}
          style={{
            minHeight: theme.sizes.touchTarget,
            paddingHorizontal: theme.spacing.md,
            justifyContent: 'center',
            borderRadius: theme.radii.pill,
            borderWidth: 1,
            borderColor: value === option.value ? theme.colors.brand : theme.colors.border,
            backgroundColor:
              value === option.value
                ? solid
                  ? theme.colors.brand
                  : theme.tones.brand.background
                : solid
                  ? theme.colors.raised
                  : theme.colors.surface,
          }}
        >
          <AppText
            variant="caption"
            tone={value === option.value ? (solid ? undefined : 'brand') : 'muted'}
            style={value === option.value && solid ? { color: theme.colors.onBrand } : undefined}
          >
            {option.label}
          </AppText>
        </Pressable>
      ))}
    </Stack>
  );
  return (
    <Stack>
      {showLabel && <AppText variant="label">{label}</AppText>}
      {horizontal ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          {choices}
        </ScrollView>
      ) : (
        choices
      )}
    </Stack>
  );
}
