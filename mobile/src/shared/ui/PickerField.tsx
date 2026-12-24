import { ActivityIndicator, View } from 'react-native';
import { AppText } from './AppText';
import { Icon, type IconName } from './Icon';
import { Pressable } from './Pressable';
import { Stack } from './Stack';
import { fieldMessageLiveRegion } from './live-region';
import { isUnset, pickerSpokenLabel } from './picker-spoken';
import { useTheme } from '../theme/ThemeProvider';

/**
 * The face of a control that opens a list, a date or a clock: a small label, then a bordered field
 * with the value at the left and a chevron at the right, so it never reads as an action button
 * (#4349 choice 1). What opens is the caller's.
 */
export function PickerField({
  label,
  value,
  icon,
  onPress,
  disabled = false,
  busy = false,
  error,
}: {
  label: string;
  value: string;
  /** Drawn in place of the value's words, which are still spoken: for a field too narrow for them. */
  icon?: IconName;
  onPress: () => void;
  disabled?: boolean;
  /** The choices are being read: a spinner stands where the chevron was, and a press waits. */
  busy?: boolean;
  /** Why the choice was refused, drawn under the field and announced. */
  error?: string;
}) {
  const { theme } = useTheme();
  return (
    <Stack gap="xs">
      {/* The field speaks the label itself, so TalkBack does not stop here as well. */}
      <AppText
        variant="caption"
        tone="muted"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {label}
      </AppText>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={pickerSpokenLabel(label, value)}
        accessibilityState={{ disabled: disabled || busy, busy }}
        disabled={disabled || busy}
        onPress={onPress}
        style={{
          minHeight: theme.sizes.touchTarget,
          flexDirection: 'row',
          alignItems: 'center',
          gap: theme.spacing.sm,
          paddingHorizontal: theme.spacing.md,
          paddingVertical: theme.spacing.sm,
          borderRadius: theme.radii.control,
          borderWidth: 1,
          borderColor: error ? theme.colors.danger : theme.colors.border,
          backgroundColor: disabled ? theme.colors.raised : theme.colors.surface,
        }}
      >
        {icon ? (
          <View style={{ flex: 1, alignItems: 'center' }}>
            <Icon name={icon} tone={disabled ? 'muted' : 'text'} />
          </View>
        ) : (
          <AppText
            tone={isUnset(value) ? 'muted' : 'text'}
            style={[{ flex: 1, minWidth: 0 }, disabled ? { color: theme.colors.disabled } : null]}
          >
            {value}
          </AppText>
        )}
        {busy ? (
          <ActivityIndicator color={theme.colors.muted} />
        ) : (
          <Icon name="expand" tone="muted" size={theme.sizes.iconSmall} />
        )}
      </Pressable>
      {!!error && (
        <AppText variant="caption" tone="danger" accessibilityLiveRegion={fieldMessageLiveRegion(true)}>
          {error}
        </AppText>
      )}
    </Stack>
  );
}
