import { feedback } from '../../integrations/feedback/haptics';
import { Switch } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import { AppText } from './AppText';
import { Stack } from './Stack';

export function SwitchRow({
  label,
  value,
  onValueChange,
  disabled,
  compact = false,
  inline = false,
  labelHidden = false,
  hint,
}: {
  label: string;
  value: boolean;
  onValueChange: (value: boolean) => void;
  disabled?: boolean;
  compact?: boolean;
  inline?: boolean;
  /** The visible label is a duplicate of the switch's spoken name; TalkBack reads it once, from the switch. */
  labelHidden?: boolean;
  /** Spoken after the switch's name and state. */
  hint?: string;
}) {
  const { theme } = useTheme();
  return (
    <Stack
      direction="row"
      align="center"
      justify="space-between"
      gap={compact ? 'xs' : 'lg'}
      style={inline ? { flexShrink: 1, minWidth: 0 } : undefined}
    >
      <AppText
        variant={compact ? 'caption' : 'body'}
        tone={compact ? 'muted' : 'text'}
        style={inline ? { flexShrink: 1 } : { flex: 1 }}
        accessibilityElementsHidden={labelHidden || undefined}
        importantForAccessibility={labelHidden ? 'no-hide-descendants' : undefined}
      >
        {label}
      </AppText>
      <Switch
        accessibilityLabel={label}
        accessibilityHint={hint}
        value={value}
        onValueChange={(next) => {
          feedback();
          onValueChange(next);
        }}
        disabled={disabled}
        trackColor={{ false: theme.off.track, true: theme.colors.brand }}
        thumbColor={theme.off.thumb}
      />
    </Stack>
  );
}
