import { useState } from 'react';
import { ListRow } from './ListRow';
import { Sheet } from './Sheet';
import { TextField } from './TextField';
import { PickerField } from './PickerField';
import { pickerOptionRow } from './picker-spoken';

export function Picker({
  label,
  value,
  options,
  onChange,
  disabled = false,
  searchable = false,
  display,
  error,
}: {
  label: string;
  value: string;
  options: readonly { value: string; label: string; subtitle?: string }[];
  onChange: (value: string) => void;
  disabled?: boolean;
  searchable?: boolean;
  /** What the field shows instead of the chosen option's label (a value no option holds, say). */
  display?: string;
  /** Why the choice was refused, drawn under the field and announced. */
  error?: string;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const selected = options.find((option) => option.value === value);
  return (
    <>
      <PickerField
        label={label}
        value={display ?? selected?.label ?? 'Choose'}
        error={error}
        disabled={disabled}
        onPress={() => {
          setSearch('');
          setOpen(true);
        }}
      />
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
