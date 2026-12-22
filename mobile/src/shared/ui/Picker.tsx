import { useState } from 'react';
import { AppButton } from './AppButton';
import { ListRow } from './ListRow';
import { Sheet } from './Sheet';
import { TextField } from './TextField';
import { Stack } from './Stack';
import { AppText } from './AppText';
import { pickerOptionRow, pickerSpokenLabel } from './picker-spoken';
import { fieldMessageLiveRegion } from './live-region';
import { useTheme } from '../theme/ThemeProvider';

export function Picker({
  label,
  value,
  options,
  onChange,
  disabled = false,
  searchable = false,
  compact = false,
  display,
  error,
}: {
  label: string;
  value: string;
  options: readonly { value: string; label: string; subtitle?: string }[];
  onChange: (value: string) => void;
  disabled?: boolean;
  searchable?: boolean;
  compact?: boolean;
  /** What the row shows instead of the chosen option's label (a value no option holds, say). */
  display?: string;
  /** Why the choice was refused, drawn under the row and announced. */
  error?: string;
}) {
  const { theme } = useTheme();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const selected = options.find((option) => option.value === value);
  return (
    <>
      <Stack gap="xs">
        {compact && (
          <AppText variant="caption" tone="muted">
            {label}
          </AppText>
        )}
        <AppButton
          title={
            compact
              ? (display ?? selected?.label ?? 'Choose')
              : `${label}: ${display ?? selected?.label ?? 'Choose'}`
          }
          style={{
            ...(compact
              ? {
                  minHeight: theme.sizes.touchTarget,
                  paddingHorizontal: theme.spacing.sm,
                  paddingVertical: theme.spacing.sm,
                }
              : null),
            ...(error ? { borderColor: theme.colors.danger } : null),
          }}
          accessibilityLabel={pickerSpokenLabel(label, display ?? selected?.label)}
          variant="surface"
          disabled={disabled}
          onPress={() => {
            setSearch('');
            setOpen(true);
          }}
        />
        {!!error && (
          <AppText variant="caption" tone="danger" accessibilityLiveRegion={fieldMessageLiveRegion(true)}>
            {error}
          </AppText>
        )}
      </Stack>
      <Sheet visible={open} title={label} onClose={() => setOpen(false)}>
        {searchable && <TextField label="Search" value={search} onChangeText={setSearch} />}
        {options
          .filter((option) =>
            `${option.label} ${option.subtitle ?? ''}`.toLowerCase().includes(search.toLowerCase()),
          )
          .map((option) => {
            const row = pickerOptionRow(option, value);
            return (
              <ListRow
                key={option.value}
                title={row.title}
                accessibilityLabel={row.spokenLabel}
                checked={row.checked}
                subtitle={option.subtitle}
                onPress={() => {
                  onChange(option.value);
                  setOpen(false);
                }}
              />
            );
          })}
      </Sheet>
    </>
  );
}
