import { useState } from 'react';
import { SESSION_ICON_CHOICES } from '@trainingai/shared/session-icons';
import { IconTileGrid, PickerField, Sheet } from '../../shared/ui';
import { sessionIconOptions, storedIconName } from '../workouts/components/session-icon-names';

export const DEFAULT_SESSION_ICON = '💪';

export function SessionIconPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (emoji: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const selected = SESSION_ICON_CHOICES.find((choice) => choice.emoji === value);
  return (
    <>
      <PickerField
        label="Icon"
        value={selected?.label ?? 'Choose'}
        icon={storedIconName(value) ?? 'workout'}
        onPress={() => setOpen(true)}
      />
      <Sheet visible={open} title="Icon" onClose={() => setOpen(false)}>
        <IconTileGrid
          options={sessionIconOptions()}
          selectedId={value}
          onSelect={(emoji) => {
            onChange(emoji);
            setOpen(false);
          }}
        />
      </Sheet>
    </>
  );
}
