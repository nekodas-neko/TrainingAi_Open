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
  bare = false,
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
  /** Only the switch, on a 48 dp target, for a row that shows the label itself. `label` is still its spoken name. */
  bare?: boolean;
}) {
  const { theme } = useTheme();
  const control = (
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
      style={bare ? { minWidth: theme.sizes.touchTarget, minHeight: theme.sizes.touchTarget } : undefined}
    />
  );
  if (bare) return control;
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
      {control}
    </Stack>
  );
}
