import { TextInput } from 'react-native';
import { Stack } from './Stack';
import { IconButton } from './IconButton';
import { useTheme } from '../theme/ThemeProvider';
import { MAX_TEXT_SCALE } from '../theme/text-scale';
import { withGeist } from '../theme/fonts';
export function ChatComposer({
  value,
  onChange,
  onSend,
  busy,
  onStop,
  disabled,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  busy: boolean;
  onStop: () => void;
  disabled: boolean;
  /** What the empty box says; the caller words it, this component holds no wording of its own. */
  placeholder: string;
}) {
  const { theme, allowFontScaling } = useTheme();
  return (
    <Stack direction="row" align="center">
      <TextInput
        allowFontScaling={allowFontScaling}
        maxFontSizeMultiplier={MAX_TEXT_SCALE}
        accessibilityLabel="Message Coach"
        placeholder={placeholder}
        placeholderTextColor={theme.colors.muted}
        value={value}
        onChangeText={onChange}
        multiline
        maxLength={12000}
        editable={!disabled}
        style={{
          flex: 1,
          minHeight: theme.sizes.touchTarget,
          maxHeight: 130,
          padding: theme.spacing.md,
          borderRadius: theme.radii.control,
          backgroundColor: theme.colors.raised,
          color: theme.colors.text,
          ...withGeist(theme.typography.input),
        }}
      />
      <IconButton
        icon={busy ? 'close' : 'up'}
        label={busy ? 'Stop reply' : 'Send message'}
        disabled={disabled || (!busy && !value.trim())}
        onPress={busy ? onStop : onSend}
      />
    </Stack>
  );
}
