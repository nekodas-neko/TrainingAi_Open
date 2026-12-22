import { TextField } from '../../../shared/ui';

/**
 * The typed-distance box on the done screen and in the editor. A refused save puts its reason in
 * the field's own error line, which the shared field announces, and the typed text stays put.
 */
export function ActivityDistanceField({
  label,
  value,
  error,
  onChange,
  placeholder,
  maxLength,
}: {
  label: string;
  value: string;
  error?: string | null;
  onChange: (value: string) => void;
  placeholder?: string;
  maxLength?: number;
}) {
  return (
    <TextField
      label={label}
      value={value}
      onChangeText={onChange}
      keyboardType="decimal-pad"
      placeholder={placeholder}
      maxLength={maxLength}
      error={error ?? undefined}
    />
  );
}
